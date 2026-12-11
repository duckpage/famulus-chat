// @duckpage/famulus-chat: the agent's chat with its owner; other modules send with `ctx.modules.get('chat')?.notify(text)`.
export { MODULE, ChatModule, sendMessage, chatFromForm } from './chat';
export { CHAT_PROVIDERS, TelegramChannel, TalkChannel, createChannel } from './channels';
export type { ChatConfig, ChatProvider, Channel, IncomingMessage, TelegramConfig, TalkConfig } from './channels';
