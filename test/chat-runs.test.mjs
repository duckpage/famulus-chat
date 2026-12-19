// The chat on the core's runs: a request is a run that answers in the chat, the conversation continues while recent,
// the agent's questions are asked here and answered with ctx.owner, a question answered elsewhere is no longer asked.
// The core's run service with a fake harness and a fake channel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const require = createRequire(import.meta.url);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'famulus-chat-runs-'));
process.env.DATA_DIR = dataDir;
process.env.SKILLS_DIR = path.join(dataDir, 'no-skills');

const { DatabaseModule, RunService, parseRunsConfig } = require('@duckpage/famulus');
const { ChatModule } = require('../dist/chat.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await sleep(10);
  }
  assert.fail(`timed out waiting for ${what}`);
}

// The agent: asks the owner when told to, otherwise answers with the prompt.
const opened = [];
const harness = {
  id: 'fake',
  async initialize() {},
  async openSession(opts) {
    opened.push(opts);
    const signal = new AbortController().signal;
    return {
      id: 's', resumeRef: opts.resume || path.join(opts.cwd, `s${opened.length}.jsonl`),
      async prompt(text) {
        if (text.startsWith('ask')) {
          const tool = opts.tools.find((t) => t.name === 'ask_owner');
          return tool.execute({ message: 'I need a choice.', questions: [{ id: 'size', question: 'Which size?', options: [{ value: 's', label: 'Small' }, { value: 'l', label: 'Large' }] }] }, signal);
        }
        return `Answer to: ${text}`;
      },
      subscribe: () => () => {},
      abort: async () => {},
      dispose: async () => {},
    };
  },
  async testConnection() { return [true, 'ok']; },
  async listModels() { return []; },
};

const sent = [];
const channel = { async send(text, replyTo) { sent.push({ text, replyTo }); }, async receive() { return []; } };
const message = (id, text) => ({ id, text, from: 'owner', fromOwner: true, addressed: true });

let database;
let runs;
let events;
let chat;

test.before(async () => {
  database = new DatabaseModule();
  await database.setup({});
  events = new EventEmitter();
  runs = new RunService({
    db: () => database.db, dbReady: async () => {}, allReady: async () => {}, harness: async () => harness,
    events, config: parseRunsConfig({}, path.join(dataDir, 'workspaces')),
  });
  chat = new ChatModule();
  chat.cfg = { provider: 'telegram', conversation_minutes: 60 };
  chat.channel = channel;
  chat.attach({ runs, owner: runs.owner, events, modules: new Map() });
});

test.after(() => database.teardown());

test('a request is a run in the chat workspace; its answer is a reply to the message', async () => {
  await chat.handle(message('m1', 'hello'));
  await until(() => sent.some((s) => s.replyTo === 'm1'), 'the reply');
  assert.deepEqual(sent.find((s) => s.replyTo === 'm1'), { text: 'Answer to: hello', replyTo: 'm1' });
  assert.match(opened[0].cwd, /workspaces[/\\]chat$/);
  assert.ok(fs.readFileSync(path.join(opened[0].cwd, 'AGENTS.md'), 'utf8').includes('ask_owner'));
  const run = await runs.get(1);
  assert.deepEqual([run.origin, run.ref, run.title], ['chat', 'm1', 'Chat: hello']);
});

test('a request soon after continues the conversation and its session; "new" starts another', async () => {
  await chat.handle(message('m2', 'and then?'));
  await until(() => sent.some((s) => s.replyTo === 'm2'), 'the reply');
  assert.equal(opened[1].resume, opened[0].resume ?? path.join(opened[0].cwd, 's1.jsonl'), 'the same harness session');
  await chat.handle(message('m3', 'new'));
  await chat.handle(message('m4', 'other topic'));
  await until(() => sent.some((s) => s.replyTo === 'm4'), 'the reply');
  assert.equal(opened[2].resume, undefined, 'a new conversation starts a new session');
  const [r2, r4] = [await runs.get(2), await runs.get(3)];
  assert.notEqual(r2.conversationId, r4.conversationId);
});

test('the agent asks: the question comes to the chat and the owner\'s reply is its answer', async () => {
  const before = sent.length;
  await chat.handle(message('m5', 'ask me'));
  await until(() => sent.slice(before).some((s) => s.text.includes('Which size?')), 'the question');
  assert.equal(sent[sent.length - 1].text, 'I need a choice.\n\nWhich size?\n1) Small\n2) Large');
  await chat.handle(message('m6', '2'));
  await until(() => sent.some((s) => s.replyTo === 'm5'), 'the answer to the request');
  assert.equal(sent.find((s) => s.replyTo === 'm5').text, 'The owner answers:\n- Which size?: Large');
});

test('a question answered elsewhere is no longer asked: the next message is a request again', async () => {
  const before = sent.length;
  const asked = new Promise((resolve) => events.once('run.request', ({ request }) => resolve(request)));
  await chat.handle(message('m7', 'ask again'));
  const request = await asked;
  await until(() => sent.slice(before).some((s) => s.text.includes('Which size?')), 'the question');
  assert.equal(await runs.owner.answer(request.id, [{ id: 'size', values: ['s'] }]), true);
  await until(() => sent.some((s) => s.replyTo === 'm7'), 'the answer to the request');
  assert.match(sent.find((s) => s.replyTo === 'm7').text, /Small/);
  await chat.handle(message('m8', 'plain request'));
  await until(() => sent.some((s) => s.replyTo === 'm8'), 'the reply');
  assert.equal(sent.find((s) => s.replyTo === 'm8').text, 'Answer to: plain request');
});

test('a request from the chat has the owner as requester; an approval is asked here and answered yes or no', async () => {
  const run = await runs.get(1);
  assert.deepEqual([run.requester, run.principal], ['owner', 'owner']);

  let before = sent.length;
  let decision = runs.owner.approve(1, { key: 'send', action: 'Send the offer to Rossi', detail: 'Total: 1200 EUR' });
  await until(() => sent.slice(before).some((s) => s.text.includes('approval is needed')), 'the approval');
  assert.equal(sent[sent.length - 1].text,
    '🔐 Your approval is needed\n\nSend the offer to Rossi\n\nTotal: 1200 EUR\n\n1) Approve\n2) Reject\nReply yes or no; a note may follow.');
  await chat.handle(message('m9', 'ok, send it today'));
  assert.deepEqual(await decision, { approved: true, status: 'answered', note: 'send it today', requestId: (await decision).requestId });

  before = sent.length;
  decision = runs.owner.approve(1, { key: 'delete', action: 'Delete the old quotes' });
  await until(() => sent.slice(before).some((s) => s.text.includes('Delete the old quotes')), 'the approval');
  await chat.handle(message('m10', 'maybe later'));
  assert.deepEqual([(await decision).approved, (await decision).note], [false, 'maybe later']);
});

test('core notifications are forwarded to the chat unless turned off', async () => {
  const before = sent.length;
  events.emit('notification', { notification: { id: 1, text: 'Order 42 imported', source: 'odoo' } });
  await until(() => sent.slice(before).some((s) => s.text === 'Order 42 imported'), 'the notification');
  assert.equal(sent[sent.length - 1].text, 'Order 42 imported');

  const quiet = [];
  const other = new EventEmitter();
  const off = new ChatModule();
  off.cfg = { provider: 'telegram', forward_notifications: false };
  off.channel = { async send(text) { quiet.push(text); }, async receive() { return []; } };
  off.attach({ events: other, modules: new Map() });
  other.emit('notification', { notification: { id: 2, text: 'Not forwarded', source: 'downloader' } });
  await sleep(30);
  assert.deepEqual(quiet, []);
  off.teardown();
});


test('a message without text, such as a photo, is ignored and starts no run', async () => {
  const before = sent.length;
  await chat.handle(message('m-photo', ''));
  await sleep(80);
  assert.equal(sent.length, before);
});
