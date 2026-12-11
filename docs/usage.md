# Usage

`@duckpage/famulus-chat` is the chat between the agent and its owner, on Telegram or Nextcloud Talk. It was
`@famulus/notify`: it still sends notifications, and it also reads the chat.

## Notifications

From the agent and from other modules:

```ts
const chat = ctx.modules.get('chat') as any;
await chat?.notify('Order 42 imported');   // best effort: false when not sent, never throws
```

`send(text)` does the same, for messages that are not notifications. Long messages are split in numbered parts.

## Cloud consultations

With the core's [cloud consult](https://github.com/duckpage/famulus/blob/main/docs/cloud-consult.md) on, every
consultation — sent, refused, paused or over the limit — is copied into the chat with its question, the reason when
refused, and the answer. Turn it off with `mirror_consult: false`.

## Commands

The owner writes a whole message:

| message | effect |
|---|---|
| `stop` | pauses cloud consultations: they are refused until `start` or a restart |
| `start` | resumes them |
| `status` | the state of cloud consultations and the cloud model |
| `help` | the list of commands |

Messages from anyone else, and the bot's own, are not commands. With a core without cloud consult the module only
sends and reads.

## Reading the chat

New messages are read by long polling — Telegram `getUpdates`, the Talk chat API — so there is no webhook and no
public URL. At start the module skips what was written while the agent was down, so an old `stop` is not replayed.
When the service cannot be reached, it retries from 5 seconds up to 5 minutes, and the status bar shows the error.

Every incoming message is emitted on the agent's event bus as `chat.message` (`{ text, from, fromOwner }`), so other
modules can add their own commands:

```ts
setup(config, ctx) {
  ctx.events.on('chat.message', (msg) => {
    if (msg.fromOwner && msg.text.trim() === 'report') { /* ... */ }
  });
}
```
