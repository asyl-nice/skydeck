// The chat's folded runs of steps (web/chat-steps.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { stepKind, stepsPhrase } from '../../web/chat-steps.js';

test('stepsPhrase: counts each kind, in the order they first came', () => {
  const kinds = ['Bash', 'Read', 'Bash', 'thinking', 'Read', 'Bash'].map(stepKind);
  assert.equal(stepsPhrase(kinds), 'Ran 3 commands, read 2 files, thought');
});

test('stepsPhrase: one of a kind, and a tool it does not know by name', () => {
  assert.equal(
    stepsPhrase(['Edit', 'mcp__jira__get', 'mcp__jira__get'].map(stepKind)),
    'Edited a file, used mcp__jira__get 2 times',
  );
});
