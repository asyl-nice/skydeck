// The chat view's reader (src/claude/chat.ts): what a transcript's records become, what a read
// since a version sends, a reset when the file shrank, a line read only once it ends, and images.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { createChats, MAX_SENT, TAIL_BYTES } from '../../src/claude/chat.ts';
import { sanitizeLines } from '../../src/text/sanitize.ts';
import { S1, testPlatform } from '../helpers/platform.ts';

const PNG = 'iVBORw0KGgo=';
const line = (record: Record<string, unknown>): string => `${JSON.stringify(record)}\n`;
const user = (uuid: string, content: unknown, extra: Record<string, unknown> = {}): string =>
  line({
    type: 'user',
    uuid,
    timestamp: '2026-12-07T10:00:00.000Z',
    message: { role: 'user', content },
    ...extra,
  });
const assistant = (uuid: string, content: unknown[]): string =>
  line({
    type: 'assistant',
    uuid,
    timestamp: '2026-12-07T10:00:01.000Z',
    message: { role: 'assistant', content },
  });

function world(t: TestContext) {
  const { platform, places } = testPlatform(t);
  const folder = join(places.claudeHome, 'projects', 'demo');
  mkdirSync(folder, { recursive: true });
  const path = join(folder, `${S1}.jsonl`);
  writeFileSync(path, '');
  return { chats: createChats(platform.files), path };
}

test('records become messages; meta, side chains and unknown records are left out', (t) => {
  const { chats, path } = world(t);
  appendFileSync(
    path,
    user('u1', 'hello', { origin: { kind: 'human' } }) +
      user('u2', 'caveat', { isMeta: true }) +
      user('u3', '<command-name>/pr-fix</command-name><command-args>7</command-args>', {
        origin: { kind: 'human' },
      }) +
      assistant('a1', [
        { type: 'thinking', thinking: 'hm' },
        { type: 'text', text: '**done**' },
        {
          type: 'tool_use',
          id: 'tool1',
          name: 'Bash',
          input: { command: 'ls -la', description: 'list' },
        },
      ]) +
      line({
        type: 'assistant',
        uuid: 'a2',
        isSidechain: true,
        message: { content: [{ type: 'text', text: 'side' }] },
      }) +
      line({ type: 'summary', uuid: 'x1' }) +
      'not json\n',
  );
  const chat = chats.read(path, null, 0);
  assert.ok(chat !== null);
  assert.equal(chat.reset, true);
  assert.deepEqual(
    chat.messages.map((m) => [m.role, m.kind ?? null, m.text ?? m.summary ?? null]),
    [
      ['user', null, 'hello'],
      ['system', 'command', '/pr-fix 7'],
      ['thinking', null, 'hm'],
      ['agent', null, '**done**'],
      ['tool', null, 'ls -la'],
    ],
  );
  assert.equal(chat.messages[1]?.typed, true);
  assert.equal(chat.messages[0]?.ts, Date.parse('2026-12-07T10:00:00.000Z'));
  assert.equal(chat.messages[4]?.input, 'ls -la');
  assert.equal(chat.messages[4]?.result, null);
});

test('a read since a version sends only what changed, a tool result changes its tool', (t) => {
  const { chats, path } = world(t);
  appendFileSync(
    path,
    assistant('a1', [{ type: 'tool_use', id: 'tool1', name: 'Read', input: { file_path: '/a' } }]),
  );
  const first = chats.read(path, null, 0);
  assert.ok(first !== null);
  appendFileSync(
    path,
    user('u1', [
      { type: 'tool_result', tool_use_id: 'tool1', content: 'text of a', is_error: false },
    ]) + assistant('a2', [{ type: 'text', text: 'read it' }]),
  );
  const next = chats.read(path, first.epoch, first.version);
  assert.ok(next !== null);
  assert.equal(next.reset, false);
  assert.deepEqual(
    next.messages.map((m) => [m.id, m.result ?? m.text]),
    [
      ['tool1', 'text of a'],
      ['a2:0', 'read it'],
    ],
  );
  const same = chats.read(path, next.epoch, next.version);
  assert.deepEqual(same?.messages, []);
});

test('a line is read once it ends; a shrunk file is read again from the start', (t) => {
  const { chats, path } = world(t);
  const whole = assistant('a1', [{ type: 'text', text: 'one' }]);
  appendFileSync(path, whole.slice(0, 20));
  const first = chats.read(path, null, 0);
  assert.deepEqual(first?.messages, []);
  appendFileSync(path, whole.slice(20));
  const second = chats.read(path, first?.epoch ?? null, first?.version ?? 0);
  assert.deepEqual(
    second?.messages.map((m) => m.text),
    ['one'],
  );
  writeFileSync(path, assistant('b1', [{ type: 'text', text: 'new' }]).slice(0, 10));
  writeFileSync(path, assistant('b1', [{ type: 'text', text: 'x' }]));
  const third = chats.read(path, second?.epoch ?? null, second?.version ?? 0);
  assert.equal(third?.reset, true);
  assert.deepEqual(
    third?.messages.map((m) => m.text),
    ['x'],
  );
});

test('a first read sends the last messages and counts the rest', (t) => {
  const { chats, path } = world(t);
  let text = '';
  for (let i = 0; i < MAX_SENT + 5; i++)
    text += assistant(`a${i}`, [{ type: 'text', text: `m${i}` }]);
  appendFileSync(path, text);
  const chat = chats.read(path, null, 0);
  assert.equal(chat?.earlier, 5);
  assert.equal(chat?.messages.length, MAX_SENT);
  assert.equal(chat?.messages[0]?.text, 'm5');
});

test('an image is named by the message and read from its line; other kinds are refused', (t) => {
  const { chats, path } = world(t);
  appendFileSync(
    path,
    user('u1', [
      { type: 'text', text: 'look [Image #1]' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } },
      { type: 'image', source: { type: 'base64', media_type: 'image/svg+xml', data: PNG } },
    ]),
  );
  const chat = chats.read(path, null, 0);
  const m = chat?.messages[0];
  assert.equal(m?.text, 'look');
  assert.deepEqual(m?.images, [1, 2]);
  assert.equal(chats.image(path, 'u1', 1), `data:image/png;base64,${PNG}`);
  assert.equal(chats.image(path, 'u1', 2), null);
  assert.equal(chats.image(path, 'u1', 0), null);
  assert.equal(chats.image(path, 'nope', 1), null);
});

test('escape sequences are taken out of the text, line breaks stay', (t) => {
  const { chats, path } = world(t);
  appendFileSync(path, assistant('a1', [{ type: 'text', text: 'a\x1b[31mred\x1b[0m\nb\r' }]));
  assert.equal(chats.read(path, null, 0)?.messages[0]?.text, 'ared\nb');
});

test('a file that is gone reads as null', (t) => {
  const { chats, path } = world(t);
  assert.equal(chats.read(`${path}.gone`, null, 0), null);
});

test('a long transcript is read from its last bytes only, and says so', (t) => {
  const { chats, path } = world(t);
  const filler = assistant('old', [{ type: 'text', text: 'x'.repeat(TAIL_BYTES) }]);
  appendFileSync(path, filler + assistant('a1', [{ type: 'text', text: 'last' }]));
  const chat = chats.read(path, null, 0);
  assert.equal(chat?.cut, true);
  assert.deepEqual(
    chat?.messages.map((m) => m.text),
    ['last'],
  );
  assert.equal(chats.read(path, chat?.epoch ?? null, chat?.version ?? 0)?.cut, false);
});

test('sanitizeLines keeps line breaks and tabs, drops escapes, CR and other controls', () => {
  assert.equal(sanitizeLines('a\tb\r\nc\x1b]0;title\x07d\u0000‮'), 'a\tb\ncd');
});
