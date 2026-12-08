// The chat view's terminal fit (web/chat-fit.js): the rows of Claude Code's input block, on
// screens copied from real sessions (tmux capture-pane, 2026-12-08).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LEAST_ROWS, fitRows, inputBlock, isRule } from '../../web/chat-fit.js';

const RULE = '─'.repeat(120);
const STATUS = [
  '    Claude Opus 5.5   █████████████│███│██████ c 9% (90k/1000k) ~/work/dx-claude $32.18',
  '  ⏵⏵ auto mode on (shift+tab to cycle)',
];

const transcript = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => (i % 3 === 2 ? '' : `● line ${i} of the answer`));

test('isRule: a plain rule, a labelled one, and text that only starts with one', () => {
  assert.equal(isRule(RULE), true);
  assert.equal(isRule(`${'─'.repeat(90)} skydeck-plugin-loader-issue ─`), true);
  assert.equal(isRule('▔'.repeat(50)), true);
  assert.equal(isRule('─── a heading with a lot of words after the short rule'), false);
  assert.equal(isRule('──'), false);
  assert.equal(isRule('● some text'), false);
});

test('inputBlock: an empty prompt box with its status lines', () => {
  const rows = [...transcript(20), '', RULE, '❯ ', RULE, ...STATUS];
  assert.deepEqual(inputBlock(rows), { top: 21, bottom: 25 });
});

test('inputBlock: typed text over several lines, and the spinner above the box', () => {
  const rows = [
    ...transcript(10),
    '✻ Worked for 23s · done 9:18 AM · 1 shell still running',
    '',
    '',
    RULE,
    '❯ теперь давай по плану',
    '  1) нам нужно в ввиде надстройки',
    '  2) так же добавить режим чата',
    `${'─'.repeat(100)} skydeck-plugin-loader-issue ─`,
    ...STATUS,
  ];
  assert.deepEqual(inputBlock(rows), { top: 10, bottom: 19 });
});

test('inputBlock: a past message with ❯ in the transcript is not the prompt', () => {
  const rows = ['❯ an earlier message', ...transcript(6), RULE, '❯ ', RULE, ...STATUS];
  assert.deepEqual(inputBlock(rows), { top: 7, bottom: 11 });
});

test('inputBlock: the exit menu', () => {
  const rows = [
    ...transcript(12),
    '▔'.repeat(80),
    '  Background work is running',
    '  The following will stop when you exit:',
    '  shell · Watch PR 130 until it is merged or closed',
    '  ❯ 1. Exit and stop tasks',
    '    2. Move to background and exit',
    '    3. Stay',
    '  Enter to confirm · Esc to cancel',
    '',
  ];
  assert.deepEqual(inputBlock(rows), { top: 12, bottom: 19 });
});

test('inputBlock: a question menu with options', () => {
  const rows = [
    ...transcript(8),
    RULE,
    ' ←  ☐ Туннели  ☐ Чат  ✔ Submit  →',
    '',
    'Как сделать кнопку туннелей?',
    '',
    '❯ 1. Общая кнопка (Советую)',
    '     skydeck один раз учится рисовать кнопки из настроек.',
    '  2. Прямо в форке',
    '     Быстрее.',
    '',
    'Enter to select · ↑/↓ to navigate · Esc to cancel',
  ];
  assert.deepEqual(inputBlock(rows), { top: 8, bottom: 18 });
});

test('inputBlock: a shell or an empty screen has none', () => {
  assert.equal(inputBlock(['assylbekm@host:~$ ls', 'a  b  c', 'assylbekm@host:~$ ', '', '']), null);
  assert.equal(inputBlock(['', '', '']), null);
});

test('fitRows: held to LEAST_ROWS and to the most it may take', () => {
  const short = [...transcript(5), RULE, '❯ ', RULE];
  const one = fitRows(short, 30);
  assert.ok(one !== null);
  assert.equal(one.bottom - one.top + 1, LEAST_ROWS);
  const long = [...transcript(4), RULE, '❯ a', ...Array.from({ length: 30 }, () => '  more'), RULE];
  const cut = fitRows(long, 10);
  assert.ok(cut !== null);
  assert.deepEqual(cut, { top: long.length - 10, bottom: long.length - 1 });
});
