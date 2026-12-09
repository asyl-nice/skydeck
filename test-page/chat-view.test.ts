// The chat view's layout (web/chat.js chatSplit, web/chat.css): with the chat on, the session's
// header is one line, and the terminal under the chat keeps its whole height while its box shows
// only the rows of Claude Code's input block (web/chat-fit.js). The stand-in draws such a block
// (`/claude-box`); the page has web/'s real modules.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { S1 } from '../test/helpers/platform.ts';
import { browser } from './helpers/browser.ts';
import { PAGE_WAIT_MS, launched } from './helpers/shell.ts';
import { promptOf, resumeHere, untilScreen } from './helpers/terminal.ts';

test('the chat view', async (t) => {
  const chromium = await browser(t);

  await t.test(
    'the header is one line, and the terminal box shows the prompt box only, its program keeping the whole height',
    async (t) => {
      const l = await launched(t, chromium);
      await l.page.setViewportSize({ width: 1400, height: 900 });
      await l.page.click('#chat-button');
      l.d.resumable(S1);
      await resumeHere(l.page, S1);
      await untilScreen(l.page, promptOf(S1));
      const rowsBefore = await l.page.evaluate(
        () => document.querySelector('#terminal .tv-term .xterm-rows')?.childElementCount ?? 0,
      );
      await l.page.keyboard.type('/lines 40');
      await l.page.keyboard.press('Enter');
      await l.page.keyboard.type('/claude-box a question');
      await l.page.keyboard.press('Enter');
      await untilScreen(l.page, /❯ a question/);
      await l.page.waitForFunction(
        () => {
          const zone = document.getElementById('right-zone');
          return (
            zone?.dataset['chat'] === 'on' &&
            parseFloat(zone.style.getPropertyValue('--chat-term-height')) <
              parseFloat(zone.style.getPropertyValue('--chat-term-full')) / 3
          );
        },
        null,
        { timeout: PAGE_WAIT_MS },
      );
      const shape = await l.page.evaluate(() => {
        const px = (selector: string) =>
          document.querySelector(selector)?.getBoundingClientRect().height ?? 0;
        const head = document.querySelector('#cards .card-header');
        const edge = head?.getBoundingClientRect();
        const outside = [...(head?.querySelectorAll('*') ?? [])].filter((e) => {
          const r = e.getBoundingClientRect();
          return (
            edge !== undefined &&
            r.height > 0 &&
            getComputedStyle(e).display !== 'contents' &&
            (r.top < edge.top - 1 || r.bottom > edge.bottom + 1)
          );
        }).length;
        return {
          header: px('#cards .card-header'),
          outside,
          chat: px('#chat'),
          terminal: px('#terminal'),
          box: px('#terminal .tv-term'),
        };
      });
      await l.page.screenshot({ path: '/tmp/skydeck-chat-view.png' });
      assert.ok(shape.header <= 40, `one header line, got ${shape.header} px`);
      assert.equal(shape.outside, 0, 'every header part inside its one line');
      assert.ok(
        shape.terminal < shape.box / 3,
        `the terminal box shows a part: ${JSON.stringify(shape)}`,
      );
      assert.ok(shape.chat > shape.terminal, `the chat has the room: ${JSON.stringify(shape)}`);
      const rowsAfter = await l.page.evaluate(
        () => document.querySelector('#terminal .tv-term .xterm-rows')?.childElementCount ?? 0,
      );
      assert.ok(
        rowsAfter >= rowsBefore,
        `the program kept its rows: ${rowsBefore} -> ${rowsAfter}`,
      );
      assert.deepEqual(l.problems, []);
    },
  );

  await t.test(
    "the bar's lock: locked, a drag moves nothing; unlocked, a drag fixes the height; locked again, a double click keeps it",
    async (t) => {
      const l = await launched(t, chromium);
      await l.page.setViewportSize({ width: 1400, height: 900 });
      await l.page.click('#chat-button');
      l.d.resumable(S1);
      await resumeHere(l.page, S1);
      await untilScreen(l.page, promptOf(S1));
      const bar = l.page.locator('#chat-bar');
      const drag = async () => {
        const box = await bar.boundingBox();
        assert.ok(box !== null, 'the bar is shown');
        await l.page.mouse.move(box.x + 100, box.y + 3);
        await l.page.mouse.down();
        await l.page.mouse.move(box.x + 100, box.y - 200, { steps: 4 });
        await l.page.mouse.up();
      };
      const fit = () =>
        l.page.evaluate(() => document.getElementById('right-zone')?.dataset['chatFit']);
      const lock = l.page.locator('#chat-bar .chat-bar-lock');
      assert.equal(await lock.textContent(), '🔒');
      await drag();
      assert.equal(await fit(), 'on', 'locked: the drag moved nothing');
      await lock.click();
      await drag();
      assert.equal(await fit(), 'off', 'unlocked: the drag fixed a height');
      await lock.click();
      const box = await bar.boundingBox();
      assert.ok(box !== null);
      await l.page.mouse.dblclick(box.x + 100, box.y + 3);
      assert.equal(await fit(), 'off', 'locked: the double click kept the height');
      assert.deepEqual(l.problems, []);
    },
  );

  await t.test(
    'with window.oneLineHeader the header is one line without the chat too; without it, four',
    async (t) => {
      const heights: number[] = [];
      for (const oneLineHeader of [true, false]) {
        const l = await launched(t, chromium, { window: { oneLineHeader } });
        await l.page.setViewportSize({ width: 1400, height: 900 });
        l.d.resumable(S1);
        await resumeHere(l.page, S1);
        await untilScreen(l.page, promptOf(S1));
        heights.push(
          await l.page.evaluate(
            () =>
              document.querySelector('#cards .card-header')?.getBoundingClientRect().height ?? 0,
          ),
        );
        assert.equal(
          await l.page.evaluate(() => document.getElementById('right-zone')?.dataset['chat']),
          'off',
        );
        assert.deepEqual(l.problems, []);
      }
      const [one = 0, four = 0] = heights;
      assert.ok(one <= 40, `one line: ${one} px`);
      assert.ok(four > 60, `four lines: ${four} px`);
    },
  );
});
