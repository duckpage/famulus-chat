# Usage

`@duckpage/famulus-chat` is the chat between the agent and its owner, on Telegram or Nextcloud Talk. It was
`@famulus/notify`: it still sends notifications, and it also reads the chat.

## Who the agent listens to

In a group conversation the agent takes only the messages meant for it: those that mention it (`@agent`) and the
replies to one of its messages. In a one-to-one conversation (Talk) or a private chat (Telegram) every message is
meant for it. Of these, only the owner's count: requests, commands and answers to questions come from the owner;
anyone else is ignored, since the agent can run commands on its machine. The agent answers as a reply to the message
it answers, and leaves out its own mention from what it passes on. This is the same on Telegram and on Talk.

## Requests

Every message of the owner that is not a command is a request to the agent: a
[run](https://github.com/duckpage/famulus/blob/main/docs/modules.md#runs) of the core in the workspace `chat:chat`
(`chat.project`). The agent's last message comes back to the chat as a reply to the request: only the agent writes,
the module adds no text of its own (`✓` when the agent ends without a message, `⚠️` and the error when the run
fails or is interrupted). Messages without text (a photo or file shared without a caption) are ignored: they are
neither requests nor answers. The answer arrives also when the run finishes after a restart.

A request within an hour of the last answer (`chat.conversation_minutes`) belongs to the same conversation and
continues its harness session, so the agent remembers it; `new` starts a new conversation. The core queues the runs:
one written while the agent works waits its turn, and `status` says how many are in progress.

## Questions from the agent

When a run needs something only the owner knows — a decision, a missing detail — the agent asks with
the core's `ask_owner` tool, and the question comes to the chat, whatever started the run: a chat request, an email,
a task. Each question is one
message in the agent's words, options numbered; the owner replies with a number, an option's name or in their own
words. `skip` (or `salta`) leaves a question unanswered, `cancel` (or `annulla`) skips them all. While a question
waits, the owner's next message to the agent (a mention or a reply) is its answer, not a new request. With no answer
in `runs.ask_timeout_minutes` (default 60) the agent goes on with its own judgement.

The module listens to the core's `run.request` events and answers with `ctx.owner.answer()`, the same call the CLI
and the app use: a question answered elsewhere is no longer asked here. After a restart the questions still open
are asked again.

## Approvals

A module may ask the owner before acting, e.g. famulus-email with `mail.approve_replies` before sending a reply. The
approval comes here as *🔐 Serve la tua approvazione* (in the agent's language, `ai.language`), with what is about
to happen and its detail (the reply's text). `1`,
`yes`, `ok` or `sì` approve; `2` or `no` reject; words after the first are a note (`no, too vague`). Anything else
is taken as a rejection: nothing is done without a clear yes.

## Notifications

Updates for the owner live in the core: modules send them with `ctx.notify(text)` and the agent with the
`notify_owner` tool. The chat listens to the core's `notification` event and forwards the text here, unless
`forward_notifications` is false. Long messages are split in numbered parts.

## Cloud consultations

With the core's [cloud consult](https://github.com/duckpage/famulus/blob/main/docs/cloud-consult.md) on, every
consultation — sent, refused, paused or over the limit — is copied into the chat with its question, the reason when
refused, and the answer. Turn it off with `mirror_consult: false`.

## Commands

The owner writes a whole message:

| message | effect |
|---|---|
| `new` | the next request starts a new conversation (answers `✓`) |
| `stop` | pauses cloud consultations: they are refused until `start` or a restart |
| `start` | resumes them |
| `status` | whether the agent is working on a request, and the state of cloud consultations |
| `help` | the list of commands |

Messages from anyone else, and the bot's own, are neither commands nor requests: anyone in the chat can read it,
only the owner drives the agent.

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
