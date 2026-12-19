// Talk: a mention of the agent is what addresses it, and it is taken out of the text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { talkText } = createRequire(import.meta.url)('../dist/channels.js');

test('the agent mention is removed, other mentions stay readable', () => {
  const msg = {
    message: '{mention-user1} chiedi a {mention-user2} il report',
    messageParameters: {
      'mention-user1': { type: 'user', id: 'anubi', name: 'Anubi' },
      'mention-user2': { type: 'user', id: 'mario', name: 'Mario' },
    },
  };
  assert.deepEqual(talkText(msg, 'anubi'), { text: 'chiedi a @Mario il report', mentioned: true });
});

test('no mention of the agent: not addressed by mention', () => {
  const msg = { message: 'ciao {mention-user1}', messageParameters: { 'mention-user1': { type: 'user', id: 'mario', name: 'Mario' } } };
  assert.deepEqual(talkText(msg, 'anubi'), { text: 'ciao @Mario', mentioned: false });
  assert.deepEqual(talkText({ message: 'ciao a tutti' }, 'anubi'), { text: 'ciao a tutti', mentioned: false });
});


test('a shared file without a caption is not turned into text', () => {
  const file = {
    message: '{file}',
    messageParameters: { file: { type: 'file', id: '42', name: 'photo.jpg', mimetype: 'image/jpeg' } },
  };
  assert.deepEqual(talkText(file, 'anubi'), { text: '', mentioned: false });
  const captioned = {
    message: '{mention-user1} guarda {file}',
    messageParameters: {
      'mention-user1': { type: 'user', id: 'anubi', name: 'Anubi' },
      file: { type: 'file', id: '42', name: 'photo.jpg', mimetype: 'image/jpeg' },
    },
  };
  assert.deepEqual(talkText(captioned, 'anubi'), { text: 'guarda', mentioned: true });
});
