// The chat's folded runs of steps (web/chat.js regroup, web/chat-steps.js): the real module in a
// bare page, fed by a stand-in `act chat` over three polls — a run appended, one of its calls
// updated in place, and a new run after an answer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { browser, newPage } from './helpers/browser.ts';

const WEB = new URL('../web/', import.meta.url);

test('a run of two or more steps is one fold that says what they did, kept through updates', async (t) => {
  const chromium = await browser(t);
  const page = await newPage(t, chromium);
  await page.route('http://chat.test/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === '')
      return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
    return route.fulfill({
      contentType: 'text/javascript',
      body: readFileSync(new URL(path, WEB)),
    });
  });
  await page.goto('http://chat.test/');
  const shots = await page.evaluate(async () => {
    const url = '/chat.js';
    const { createChat } = (await import(url)) as {
      createChat: (root: HTMLElement, deps: unknown) => { show: (id: string | null) => void };
    };
    const tool = (id: string, name: string, result: string | null = 'ok') => ({
      id,
      role: 'tool',
      name,
      summary: name,
      input: '{}',
      result,
      ts: null,
    });
    const polls = [
      [{ id: 'u1', role: 'user', text: 'hi', ts: null }, tool('t1', 'Bash'), tool('t2', 'Read')],
      [tool('t3', 'Bash', null)],
      [tool('t3', 'Bash', 'fine'), { id: 'a1', role: 'agent', text: 'done', ts: null }],
      [tool('t4', 'Grep'), tool('t5', 'Edit'), tool('t6', 'thinking')],
    ];
    const root = document.getElementById('root') as HTMLElement;
    const list = (): string =>
      [...(root.querySelector('.chat-list')?.children ?? [])]
        .map((c) =>
          c.classList.contains('chat-steps')
            ? `[${c.querySelector('summary')?.textContent} ${c.querySelector('.chat-steps-body')?.children.length}]`
            : (c.className.split(' ').at(-1) ?? ''),
        )
        .join(' ');
    let n = 0;
    const shots: string[] = [];
    let opened = false;
    const chat = createChat(root, {
      openLink() {},
      act: async () => {
        if (n > 0) shots.push(list());
        if (n === 2) {
          (root.querySelector('.chat-steps') as HTMLDetailsElement).open = true;
        }
        if (n === 3) opened = (root.querySelector('.chat-steps') as HTMLDetailsElement).open;
        const messages = polls[n] ?? [];
        n += 1;
        return {
          ok: true,
          chat: { reset: n === 1, epoch: 'e', version: n, earlier: 0, cut: false, messages },
        };
      },
    });
    chat.show('s');
    await new Promise((resolve) => setTimeout(resolve, 4500));
    return { shots, opened };
  });
  assert.deepEqual(shots.shots, [
    'chat-user [Ran a command, read a file✓ 2]',
    'chat-user [Ran 2 commands, read a file… 3]',
    'chat-user [Ran 2 commands, read a file✓ 3] chat-agent',
    'chat-user [Ran 2 commands, read a file✓ 3] chat-agent [Searched once, edited a file, thought✓ 3]',
  ]);
  assert.equal(shots.opened, true, 'the fold stays open through an update');
});
