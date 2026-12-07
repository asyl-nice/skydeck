// The chat view's Markdown (web/chat-markdown.js, pure but `build`): blocks and inline parts.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { blocks, inline } from '../../web/chat-markdown.js';

test('blocks: code, heading, lists, quote, table, paragraphs', () => {
  const text = [
    '# Title',
    '',
    '```ts',
    'const a = 1;',
    '```',
    '- one',
    '- two',
    '1. first',
    '> said',
    '| a | b |',
    '|---|---|',
    '| 1 | 2 |',
    '',
    'plain',
    'next',
  ].join('\n');
  assert.deepEqual(
    blocks(text).map((b) => b.t),
    ['h', 'pre', 'ul', 'ol', 'quote', 'table', 'p'],
  );
  const pre = blocks('```\n# not a heading\n```')[0];
  assert.deepEqual(pre, { t: 'pre', lang: '', s: '# not a heading' });
});

test('inline: code, bold, italic, links of http and https only', () => {
  assert.deepEqual(inline('a `b` **c** *d*'), [
    { t: 'text', s: 'a ' },
    { t: 'code', s: 'b' },
    { t: 'text', s: ' ' },
    { t: 'b', c: [{ t: 'text', s: 'c' }] },
    { t: 'text', s: ' ' },
    { t: 'i', c: [{ t: 'text', s: 'd' }] },
  ]);
  assert.deepEqual(inline('[x](https://e.com/a)'), [
    { t: 'a', href: 'https://e.com/a', c: [{ t: 'text', s: 'x' }] },
  ]);
  assert.deepEqual(inline('[x](javascript:alert(1))'), [
    { t: 'text', s: '[x](javascript:alert(1))' },
  ]);
  assert.deepEqual(inline('see https://e.com/p.'), [
    { t: 'text', s: 'see ' },
    { t: 'a', href: 'https://e.com/p', c: [{ t: 'text', s: 'https://e.com/p' }] },
    { t: 'text', s: '.' },
  ]);
  assert.deepEqual(inline('snake_case_name'), [{ t: 'text', s: 'snake_case_name' }]);
});
