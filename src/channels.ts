// The two chat channels, Telegram and Nextcloud Talk: send, and long-poll for new messages (no webhook, no public URL).
import * as https from 'https';
import axios from 'axios';

export type ChatProvider = 'telegram' | 'nextcloud_talk';
export const CHAT_PROVIDERS: ChatProvider[] = ['telegram', 'nextcloud_talk'];

export interface TelegramConfig {
  bot_token?: string;
  chat_id?: string | number;
  /** User id allowed to give commands; empty = the chat itself, when it is a private chat. */
  owner_id?: string | number;
}

export interface TalkConfig {
  url?: string;
  username?: string;
  password?: string;
  room_token?: string;
  ssl_verify?: boolean;
  /** Nextcloud user allowed to give commands. */
  owner?: string;
}

/** The "chat" section: the channel in use and the credentials of each channel. */
export interface ChatConfig {
  provider?: ChatProvider;
  /** Copy every cloud consultation into the chat (default true). */
  mirror_consult?: boolean;
  telegram?: TelegramConfig;
  nextcloud_talk?: TalkConfig;
}

export interface IncomingMessage {
  text: string;
  /** The sender's id on the channel. */
  from: string;
  /** True when the sender is the configured owner. */
  fromOwner: boolean;
}

export interface Channel {
  send(text: string): Promise<void>;
  /** Waits for new messages (long poll) and returns them; [] on timeout. Throws on errors. */
  receive(signal: AbortSignal): Promise<IncomingMessage[]>;
}

const TIMEOUT_MS = 15000;
const POLL_S = 30;

// A readable error: axios would include the URL, which carries the Telegram token.
export function describeError(exc: any): string {
  const status = exc?.response?.status;
  const detail = exc?.response?.data?.description || exc?.response?.data?.ocs?.meta?.message;
  if (status) return `HTTP ${status}${detail ? `: ${detail}` : ''}`;
  return exc?.code || exc?.message || String(exc);
}

export class TelegramChannel implements Channel {
  private offset = 0;
  private primed = false;

  constructor(private cfg: TelegramConfig) {
    if (!cfg.bot_token || !cfg.chat_id) throw new Error('bot_token and chat_id are required');
  }

  private url(method: string): string {
    return `https://api.telegram.org/bot${this.cfg.bot_token}/${method}`;
  }

  private get owner(): string {
    const owner = String(this.cfg.owner_id ?? '').trim();
    if (owner) return owner;
    // In a private chat the chat id is the user's id.
    return Number(this.cfg.chat_id) > 0 ? String(this.cfg.chat_id) : '';
  }

  async send(text: string): Promise<void> {
    for (const part of split(text, 4000)) {
      await axios.post(this.url('sendMessage'), { chat_id: this.cfg.chat_id, text: part, disable_web_page_preview: true }, { timeout: TIMEOUT_MS });
    }
  }

  async receive(signal: AbortSignal): Promise<IncomingMessage[]> {
    // First call: skip what was written while the agent was down, so an old "stop" is not replayed.
    if (!this.primed) {
      const res = await axios.post(this.url('getUpdates'), { offset: -1, timeout: 0 }, { timeout: TIMEOUT_MS, signal });
      const last = (res.data?.result || []).at(-1);
      if (last) this.offset = last.update_id + 1;
      this.primed = true;
    }
    const res = await axios.post(
      this.url('getUpdates'),
      { offset: this.offset, timeout: POLL_S, allowed_updates: ['message'] },
      { timeout: (POLL_S + 10) * 1000, signal },
    );
    const out: IncomingMessage[] = [];
    for (const update of res.data?.result || []) {
      this.offset = Math.max(this.offset, update.update_id + 1);
      const msg = update.message;
      if (!msg?.text || String(msg.chat?.id) !== String(this.cfg.chat_id)) continue;
      const from = String(msg.from?.id ?? '');
      out.push({ text: msg.text, from, fromOwner: Boolean(this.owner) && from === this.owner });
    }
    return out;
  }
}

export class TalkChannel implements Channel {
  private lastId = 0;
  private agent: https.Agent;

  constructor(private cfg: TalkConfig) {
    if (!cfg.url || !cfg.username || !cfg.password || !cfg.room_token) {
      throw new Error('url, username, password and room_token are required');
    }
    this.agent = new https.Agent({ rejectUnauthorized: cfg.ssl_verify !== false });
  }

  private request(signal?: AbortSignal, timeout = TIMEOUT_MS) {
    return {
      timeout,
      signal,
      auth: { username: this.cfg.username!, password: this.cfg.password! },
      headers: { 'OCS-APIRequest': 'true', Accept: 'application/json' },
      httpsAgent: this.agent,
      validateStatus: (s: number) => (s >= 200 && s < 300) || s === 304,
    };
  }

  private get chatUrl(): string {
    return `${this.cfg.url!.replace(/\/+$/, '')}/ocs/v2.php/apps/spreed/api/v1/chat/${encodeURIComponent(this.cfg.room_token!)}`;
  }

  async send(text: string): Promise<void> {
    for (const part of split(text, 30000)) await axios.post(this.chatUrl, { message: part }, this.request());
  }

  async receive(signal: AbortSignal): Promise<IncomingMessage[]> {
    // First call: start from the newest message, so an old "stop" is not replayed.
    if (!this.lastId) {
      const res = await axios.get(this.chatUrl, { ...this.request(signal), params: { lookIntoFuture: 0, limit: 1 } });
      this.lastId = Number(res.data?.ocs?.data?.[0]?.id) || 1;
    }
    const res = await axios.get(this.chatUrl, {
      ...this.request(signal, (POLL_S + 10) * 1000),
      params: { lookIntoFuture: 1, timeout: POLL_S, lastKnownMessageId: this.lastId, limit: 100 },
    });
    if (res.status === 304) return [];
    const out: IncomingMessage[] = [];
    for (const msg of res.data?.ocs?.data || []) {
      this.lastId = Math.max(this.lastId, Number(msg.id) || 0);
      if (msg.actorType !== 'users' || msg.systemMessage || msg.actorId === this.cfg.username) continue;
      const owner = String(this.cfg.owner || '').trim();
      out.push({ text: String(msg.message || ''), from: msg.actorId, fromOwner: Boolean(owner) && msg.actorId === owner });
    }
    return out;
  }
}

export function createChannel(cfg: ChatConfig): Channel {
  if (cfg.provider === 'telegram') return new TelegramChannel(cfg.telegram || {});
  if (cfg.provider === 'nextcloud_talk') return new TalkChannel(cfg.nextcloud_talk || {});
  throw new Error(`unknown chat provider: ${cfg.provider}`);
}

function split(text: string, size: number): string[] {
  if (text.length <= size) return [text];
  const parts: string[] = [];
  for (let i = 0; i < text.length; i += size) parts.push(text.slice(i, i + size));
  return parts.map((p, i) => `[${i + 1}/${parts.length}] ${p}`);
}
