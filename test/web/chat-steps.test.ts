// The chat's folded runs of steps (web/chat-steps.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { stepKind, stepLine, stepsPhrase } from '../../web/chat-steps.js';

test('stepsPhrase: counts each kind, in the order they first came', () => {
  const kinds = ['Bash', 'Read', 'Bash', 'thinking', 'Read', 'Bash'].map(stepKind);
  assert.equal(stepsPhrase(kinds), 'Ran 3 commands, read 2 files, thought');
});

test('stepsPhrase: one of a kind, and a tool it does not know by name', () => {
  assert.equal(
    stepsPhrase(['Edit', 'mcp__jira__get', 'mcp__jira__get'].map(stepKind)),
    'Edited a file, used jira 2 times',
  );
});

test('stepLine: the verb, the file and its lines added and removed, as Claude’s app says them', () => {
  const json = (o: object) => JSON.stringify(o, null, 2);
  assert.deepEqual(
    stepLine('Write', '/tmp/ci3.sh', json({ file_path: '/tmp/ci3.sh', content: 'a\nb\nc\n' })),
    {
      verb: 'Created',
      object: 'ci3.sh',
      added: 3,
      removed: 0,
    },
  );
  assert.deepEqual(
    stepLine(
      'Edit',
      '/x/notes.md',
      json({ file_path: '/x/notes.md', old_string: 'a', new_string: 'b\nc' }),
    ),
    { verb: 'Edited', object: 'notes.md', added: 2, removed: 1 },
  );
  assert.deepEqual(stepLine('Edit', '/x/notes.md', '{"file_path": "/x/no'), {
    verb: 'Edited',
    object: 'notes.md',
    added: 0,
    removed: 0,
  });
  assert.deepEqual(stepLine('Bash', 'Verified CI state', 'gh pr checks 1'), {
    verb: '',
    object: 'Verified CI state',
    added: 0,
    removed: 0,
  });
  assert.equal(stepLine('mcp__agent-bridge__inbox', '', '{}').object, 'agent-bridge');
});
