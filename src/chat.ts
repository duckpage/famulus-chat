// The agent's chat with its owner, on Telegram or Nextcloud Talk (config section "chat"; "notify" still read).
import * as core from '@duckpage/famulus';
import { BaseModule, logger, type ConfigTab, type ModuleContext, type WebUiApp } from '@duckpage/famulus';
import { CHAT_PROVIDERS, createChannel, describeError, type Channel, type ChatConfig, type IncomingMessage } from './channels';

/** Sends one message with the given config; throws when it fails. */
export async function sendMessage(cfg: ChatConfig, text: string): Promise<void> {
  try {
    await createChannel(cfg).send(text);
  } catch (exc: any) {
    throw new Error(`${cfg.provider}: ${describeError(exc)}`);
  }
}

/** The section from the tab's form; keys the form does not show are kept. */
export function chatFromForm(existing: any, form: Record<string, string>): ChatConfig {
  const prev = existing && typeof existing === 'object' ? existing : {};
  return {
    ...prev,
    provider: (form.chat_provider || '') as ChatConfig['provider'],
    mirror_consult: form.chat_mirror_consult === '1',
    telegram: {
      ...prev.telegram,
      bot_token: (form.chat_telegram_bot_token || '').trim(),
      chat_id: (form.chat_telegram_chat_id || '').trim(),
      owner_id: (form.chat_telegram_owner_id || '').trim(),
    },
    nextcloud_talk: {
      ...prev.nextcloud_talk,
      url: (form.chat_nc_url || '').trim(),
      username: (form.chat_nc_username || '').trim(),
      password: form.chat_nc_password || '',
      room_token: (form.chat_nc_room_token || '').trim(),
      ssl_verify: form.chat_nc_ssl_verify === '1',
      owner: (form.chat_nc_owner || '').trim(),
    },
  };
}

function section(config: any): ChatConfig | undefined {
  const extra = config?.extra ?? config ?? {};
  return extra.chat ?? extra.notify;
}

// A core without cloud consult has no CONSULT: the chat then has no commands, only messages.
const consult: any = (core as any).CONSULT;

const HELP = 'Commands: stop (pause cloud consultations), start (resume), status.';

export class ChatModule extends BaseModule {
  name = 'chat';
  description = 'Chat with the owner on Telegram or Nextcloud Talk: notifications, commands, cloud consultations';

  configTabs: ConfigTab[] = [{
    id: 'chat',
    label: 'Chat',
    section: 'chat',
    fields: [],
    view: 'chat-tab.view.html',
    save: (sectionValue: any, form: Record<string, string>) => chatFromForm(sectionValue, form),
  }];

  private cfg: ChatConfig | null = null;
  private channel: Channel | null = null;
  private lastError: string | null = null;
  private abort = new AbortController();
  private unsubscribe: (() => void) | null = null;

  // Test send with the values in the form, without saving them.
  webui(app: WebUiApp): void {
    app.post('/chat/test', async (request) => {
      const cfg = chatFromForm({}, request.body as Record<string, string>);
      if (!cfg.provider) return { ok: false, error: 'no channel selected' };
      try {
        await sendMessage(cfg, 'Test message from Famulus: the chat works.');
        return { ok: true };
      } catch (exc: any) {
        return { ok: false, error: String(exc?.message || exc) };
      }
    });
  }

  isAvailable(config: any): boolean {
    return CHAT_PROVIDERS.includes(section(config)?.provider as any);
  }

  setup(config: any, ctx?: ModuleContext): void {
    const extra = config?.extra ?? config ?? {};
    if (!extra.chat && extra.notify) logger.warning('chat: the "notify" section is deprecated, rename it to "chat"');
    this.cfg = section(config)!;
    this.channel = createChannel(this.cfg);
    logger.info(`chat: on (${this.cfg.provider})`);

    if (consult && this.cfg.mirror_consult !== false) {
      this.unsubscribe = consult.onConsult((event: any) => this.mirror(event));
    }
    void this.listen(ctx);
  }

  teardown(): void {
    this.abort.abort();
    this.unsubscribe?.();
  }

  get available(): boolean {
    return this.channel !== null;
  }

  /** Status bar label, e.g. "Chat (Talk)". */
  get statusLabel(): string {
    return `Chat (${this.cfg?.provider === 'nextcloud_talk' ? 'Talk' : 'Telegram'})`;
  }

  getHealthStatus(): { state: 'ok' | 'error' | 'unknown'; message?: string } {
    if (!this.channel) return { state: 'unknown' };
    return this.lastError ? { state: 'error', message: this.lastError } : { state: 'ok' };
  }

  /** Best effort: never throws, false when not sent. */
  async notify(text: string): Promise<boolean> {
    if (!this.channel) return false;
    try {
      await this.channel.send(text);
      this.lastError = null;
      return true;
    } catch (exc: any) {
      this.lastError = `${this.cfg?.provider}: ${describeError(exc)}`;
      logger.warning(`chat: sending failed: ${this.lastError}`);
      return false;
    }
  }

  /** Same as notify(), for messages that are not notifications. */
  send(text: string): Promise<boolean> {
    return this.notify(text);
  }

  // Long poll until teardown; backs off on errors so a wrong token does not hammer the service.
  private async listen(ctx?: ModuleContext): Promise<void> {
    let backoff = 5000;
    while (!this.abort.signal.aborted && this.channel) {
      try {
        const messages = await this.channel.receive(this.abort.signal);
        backoff = 5000;
        for (const message of messages) await this.handle(message, ctx);
      } catch (exc: any) {
        if (this.abort.signal.aborted) return;
        this.lastError = `${this.cfg?.provider}: ${describeError(exc)}`;
        logger.warning(`chat: receiving failed: ${this.lastError} (retry in ${backoff / 1000}s)`);
        await new Promise((resolve) => setTimeout(resolve, backoff));
        backoff = Math.min(backoff * 2, 300000);
      }
    }
  }

  private async handle(message: IncomingMessage, ctx?: ModuleContext): Promise<void> {
    // Other modules may react to the chat (e.g. commands of their own).
    ctx?.events.emit('chat.message', message);
    if (!message.fromOwner) return;
    const command = message.text.trim().toLowerCase();
    if (command === 'stop' || command === 'start') {
      if (!consult) {
        await this.notify('Cloud consultations are not available in this core.');
        return;
      }
      consult.paused = command === 'stop';
      logger.info(`chat: cloud consultations ${consult.paused ? 'paused' : 'resumed'} by the owner`);
      await this.notify(consult.paused ? 'Cloud consultations paused.' : 'Cloud consultations resumed.');
    } else if (command === 'status') {
      const state = !consult?.cloudModel ? 'off' : consult.paused ? 'paused' : consult.enabled ? 'on' : 'not configured';
      await this.notify(`Cloud consultations: ${state}${consult?.cloudModel ? ` (${consult.cloudModel})` : ''}.`);
    } else if (command === 'help') {
      await this.notify(HELP);
    }
  }

  private async mirror(event: any): Promise<void> {
    const r = event.result || {};
    const lines = [`Cloud consult (${event.source === 'escalation' ? 'automatic, session stuck' : 'asked by the agent'}): ${r.status}`];
    lines.push(`Question: ${event.question}`);
    if (r.reasons?.length) lines.push(`Why: ${r.reasons.join('; ')}`);
    if (r.answer) lines.push(`Answer: ${r.answer.length > 3000 ? `${r.answer.slice(0, 3000)}…` : r.answer}`);
    await this.notify(lines.join('\n'));
  }
}

export const MODULE = new ChatModule();
