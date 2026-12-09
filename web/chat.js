// The chat view: the selected session's transcript drawn as a conversation above its terminal
// (or alone, while the session runs elsewhere or has ended). It only reads: typing goes to the
// terminal. The page asks the server for what changed (`act chat`) about once a second while
// the view is shown; the messages live in this page's memory only.
/** @import { ChatMessage, ChatPayload, ResultMessage } from '../src/window/protocol.ts' */
import { fitRows } from './chat-fit.js';
import { build } from './chat-markdown.js';
import { stepKind, stepLine, stepsPhrase } from './chat-steps.js';

const POLL_MS = 1000;
const HIDDEN_POLL_MS = 5000;
const NEAR_BOTTOM_PX = 48;

/**
 * @typedef {object} ChatDeps
 * @property {(action: Record<string, unknown> & { kind: string }) => Promise<ResultMessage>} act
 * @property {(href: string) => void} openLink
 */

/**
 * @param {HTMLElement} root
 * @param {ChatDeps} deps
 */
export function createChat(root, deps) {
  const doc = root.ownerDocument;
  const list = doc.createElement('div');
  list.className = 'chat-list';
  const problem = doc.createElement('div');
  problem.className = 'chat-problem';
  problem.hidden = true;
  root.append(problem, list);

  /** @type {string | null} */
  let sessionId = null;
  /** @type {string | null} */
  let epoch = null;
  let version = 0;
  let asking = false;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  /** @type {Map<string, HTMLElement>} */
  const nodes = new Map();
  const images = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          images.unobserve(entry.target);
          void loadImage(/** @type {HTMLElement} */ (entry.target));
        }
      }
    },
    { root },
  );

  /** @param {string} tag @param {string} className @param {string} [text] */
  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  /** @param {ChatMessage} m @param {HTMLElement} into */
  const more = (m, into) => {
    if ((m.more ?? 0) > 0) into.append(el('div', 'chat-more', `… ${m.more} more characters`));
  };

  /** @param {HTMLElement} holder */
  async function loadImage(holder) {
    const { row, index } = holder.dataset;
    if (sessionId === null || row === undefined || index === undefined) return;
    const result = await deps.act({ kind: 'chat-image', sessionId, row, index: Number(index) });
    if (result.ok && typeof result.image === 'string') {
      const img = /** @type {HTMLImageElement} */ (el('img', 'chat-image'));
      img.src = result.image;
      img.alt = 'image';
      img.addEventListener('click', () => img.classList.toggle('chat-image-big'));
      holder.replaceChildren(img);
    } else {
      holder.textContent = 'image not available';
    }
  }

  /** @param {ChatMessage} m @param {string} label @param {string} body @param {string} className */
  const fold = (m, label, body, className) => {
    const details = /** @type {HTMLDetailsElement} */ (el('details', className));
    details.append(el('summary', '', label));
    const pre = el('pre', 'chat-pre', body);
    details.append(pre);
    more(m, details);
    return details;
  };

  /**
   * A step's line: its verb, what it acted on, the lines it added and removed, and its state
   * unless it went well.
   * @param {{ verb: string, object: string, added: number, removed: number }} line
   * @param {string} state
   */
  const stepParts = (line, state) => {
    const parts = [];
    if (line.verb !== '') parts.push(el('span', 'chat-step-verb', line.verb));
    if (line.object !== '')
      parts.push(el('span', line.verb === '' ? 'chat-step-verb' : 'chat-step-object', line.object));
    if (line.added > 0) parts.push(el('span', 'chat-step-added', `+${line.added}`));
    if (line.removed > 0) parts.push(el('span', 'chat-step-removed', `-${line.removed}`));
    if (state !== '✓') parts.push(el('span', 'chat-tool-state', state));
    return parts;
  };

  /** @param {ChatMessage} m @returns {HTMLElement} */
  function draw(m) {
    const when = m.ts === null ? '' : new Date(m.ts).toLocaleString();
    /** @type {HTMLElement} */
    let node;
    switch (m.role) {
      case 'user': {
        node = el('div', 'chat-msg chat-user');
        if ((m.text ?? '') !== '') node.append(el('div', 'chat-text', m.text));
        for (const index of m.images ?? []) {
          const holder = el('div', 'chat-image-holder', 'image');
          holder.dataset.row = m.row ?? '';
          holder.dataset.index = String(index);
          node.append(holder);
          images.observe(holder);
        }
        more(m, node);
        break;
      }
      case 'agent':
        node = el('div', 'chat-msg chat-agent');
        node.append(build(doc, m.text ?? '', deps.openLink));
        more(m, node);
        break;
      case 'thinking':
        node = fold(m, 'Thought', m.text ?? '', 'chat-msg chat-thinking');
        node.dataset.step = stepKind('thinking');
        node.dataset.state = '✓';
        break;
      case 'tool': {
        const state = m.result === null ? '…' : m.isError === true ? '✗' : '✓';
        const details = /** @type {HTMLDetailsElement} */ (
          el('details', `chat-msg chat-tool${m.isError === true ? ' chat-error' : ''}`)
        );
        const line = stepLine(m.name ?? '', m.summary ?? '', m.input ?? '');
        const summary = el('summary', '');
        summary.title = `${m.name ?? ''} ${m.summary ?? ''}`;
        summary.append(...stepParts(line, state));
        details.append(summary, el('pre', 'chat-pre', m.input ?? ''));
        if ((m.inputMore ?? 0) > 0)
          details.append(el('div', 'chat-more', `… ${m.inputMore} more characters`));
        if (m.result !== null && m.result !== undefined) {
          details.append(
            el('pre', 'chat-pre chat-result', m.result === '' ? '(no output)' : m.result),
          );
          if ((m.resultMore ?? 0) > 0)
            details.append(el('div', 'chat-more', `… ${m.resultMore} more characters`));
        }
        node = details;
        node.dataset.step = stepKind(m.name ?? '');
        node.dataset.state = state;
        node.dataset.added = String(line.added);
        node.dataset.removed = String(line.removed);
        break;
      }
      default: {
        const kind = m.kind ?? 'notice';
        if (kind === 'command') {
          node = el('div', 'chat-msg chat-command', m.text);
        } else if (kind === 'output') {
          node = el('pre', 'chat-msg chat-pre chat-output', m.text);
        } else if ((m.detail ?? '') !== '') {
          node = fold(m, m.text ?? '', m.detail ?? '', `chat-msg chat-notice chat-${kind}`);
        } else {
          node = el('div', `chat-msg chat-line chat-${kind}`, m.text);
        }
      }
    }
    node.title = when;
    return node;
  }

  /** A run of two or more steps side by side becomes one fold (web/chat-steps.js); its first
   *  fold is kept, so it stays open or shut as it was. */
  function regroup() {
    /** @param {Element} node */
    const isStep = (node) =>
      node.classList.contains('chat-steps') ||
      (node instanceof HTMLElement && node.dataset.step !== undefined);
    /** @type {Element[][]} */
    const runs = [];
    let run = /** @type {Element[]} */ ([]);
    for (const child of list.children) {
      if (isStep(child)) run.push(child);
      else if (run.length > 0) {
        runs.push(run);
        run = [];
      }
    }
    if (run.length > 0) runs.push(run);
    for (const items of runs) {
      const steps = items.flatMap((item) =>
        item.classList.contains('chat-steps')
          ? [...(item.querySelector('.chat-steps-body')?.children ?? [])]
          : [item],
      );
      if (steps.length < 2) continue;
      let group = items.find((item) => item.classList.contains('chat-steps'));
      if (group === undefined) {
        group = el('details', 'chat-msg chat-steps');
        group.append(el('summary', ''), el('div', 'chat-steps-body'));
        items[0]?.before(group);
      }
      const body = /** @type {HTMLElement} */ (group.querySelector('.chat-steps-body'));
      body.append(...steps);
      for (const item of items)
        if (item !== group && item.classList.contains('chat-steps')) item.remove();
      const kinds = steps.map((step) => /** @type {HTMLElement} */ (step).dataset.step ?? '');
      const states = steps.map((step) => /** @type {HTMLElement} */ (step).dataset.state ?? '');
      const state = states.includes('…') ? '…' : states.includes('✗') ? '✗' : '✓';
      /** @param {string} key */
      const total = (key) =>
        steps.reduce(
          (n, step) => n + Number(/** @type {HTMLElement} */ (step).dataset[key] ?? 0),
          0,
        );
      const summary = /** @type {HTMLElement} */ (group.querySelector('summary'));
      summary.replaceChildren(
        ...stepParts(
          {
            verb: stepsPhrase(kinds),
            object: '',
            added: total('added'),
            removed: total('removed'),
          },
          state,
        ),
      );
      group.classList.toggle('chat-error', state === '✗');
    }
  }

  const clear = () => {
    images.disconnect();
    nodes.clear();
    list.replaceChildren();
  };

  /** @param {ChatPayload} chat */
  function apply(chat) {
    const bottom = root.scrollHeight - root.scrollTop - root.clientHeight < NEAR_BOTTOM_PX;
    if (chat.reset) {
      clear();
      if (chat.earlier > 0 || chat.cut)
        list.append(el('div', 'chat-line chat-earlier', 'Earlier messages are not shown'));
    }
    for (const m of chat.messages) {
      const node = draw(m);
      const old = nodes.get(m.id);
      if (old !== undefined) {
        if (old instanceof HTMLDetailsElement && node instanceof HTMLDetailsElement)
          node.open = old.open;
        old.replaceWith(node);
      } else {
        list.append(node);
      }
      nodes.set(m.id, node);
    }
    regroup();
    epoch = chat.epoch;
    version = chat.version;
    if (chat.reset && list.childElementCount === 0)
      list.append(el('div', 'chat-line', 'Nothing said yet'));
    if (bottom || chat.reset) root.scrollTop = root.scrollHeight;
  }

  async function poll() {
    timer = null;
    const asked = sessionId;
    if (asked === null || asking) return;
    asking = true;
    try {
      const result = await deps.act({ kind: 'chat', sessionId: asked, epoch, since: version });
      if (asked !== sessionId) return;
      if (result.ok && result.chat !== undefined) {
        problem.hidden = true;
        apply(result.chat);
      } else {
        problem.textContent = result.error ?? 'the chat cannot be read';
        problem.hidden = false;
      }
    } finally {
      asking = false;
      if (sessionId !== null && timer === null) {
        timer = setTimeout(() => void poll(), doc.hidden ? HIDDEN_POLL_MS : POLL_MS);
      }
    }
  }

  return {
    /** The view for this session, or hidden for null. @param {string | null} id */
    show(id) {
      root.hidden = id === null;
      if (id === sessionId) return;
      sessionId = id;
      epoch = null;
      version = 0;
      problem.hidden = true;
      clear();
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (id !== null) void poll();
    },
  };
}

const FIXED_KEY = 'skydeck-chat-terminal-fixed';
const UNLOCKED_KEY = 'skydeck-chat-split-unlocked';
const LEAST_PX = 80;
const FIT_MS = 150;
const FIT_SHARE = 0.7;
const FALLBACK_SHARE = 0.4;
const EDGE_PX = 4;

/**
 * @typedef {object} FitView
 * @property {() => string[] | null} screenRows the shown terminal's screen, a text per row
 * @property {(rows: number) => number | null} heightFor CSS pixels for `rows` rows
 */

/**
 * The terminal under the chat. By default it fits Claude Code's input block (web/chat-fit.js):
 * the terminal keeps the whole height below the header — the program's size does not change —
 * and its box shows only the rows of the prompt box, its status line or a menu; the chat gets
 * the rest. A drag on the bar sets a fixed height instead, kept in this browser profile for
 * every session; a double click goes back to the fit. The bar's lock (locked unless unlocked in
 * this profile) keeps a stray press from moving it.
 * @param {HTMLElement} bar
 * @param {HTMLElement} zone
 * @param {HTMLElement} chat
 * @param {HTMLElement} terminal
 * @param {FitView} view
 * @param {(key: string, value?: string) => string | null} stored this profile's storage, null
 *   when it cannot be read; an empty value forgets the key
 */
export function chatSplit(bar, zone, chat, terminal, view, stored) {
  /** @param {string} name @param {number | null} px */
  const css = (name, px) => {
    if (px === null) zone.style.removeProperty(name);
    else zone.style.setProperty(name, `${Math.round(px)}px`);
  };
  /** @param {number | null} px */
  const fixed = (px) => {
    zone.dataset['chatFit'] = px === null ? 'on' : 'off';
    css('--chat-term-full', null);
    css('--chat-term-below', null);
    css('--chat-term-height', px);
  };
  const kept = Number(stored(FIXED_KEY) || NaN);
  fixed(Number.isFinite(kept) && kept >= LEAST_PX ? kept : null);

  const fit = () => {
    if (
      zone.dataset['chatFit'] !== 'on' ||
      zone.dataset['chat'] !== 'on' ||
      zone.dataset['pane'] !== 'terminal'
    ) {
      return;
    }
    const rows = view.screenRows();
    const one = view.heightFor(1);
    const all = rows === null ? null : view.heightFor(rows.length);
    const full = chat.offsetHeight + bar.offsetHeight + terminal.offsetHeight;
    if (rows === null || rows.length < 2 || one === null || all === null || !(full > 0)) {
      return;
    }
    const cell = (all - one) / (rows.length - 1);
    const xterm = terminal.querySelector('.xterm');
    const padTop = xterm === null ? 0 : parseFloat(getComputedStyle(xterm).paddingTop) || 0;
    const block = fitRows(rows, (full * FIT_SHARE) / cell);
    css('--chat-term-full', full);
    if (block === null) {
      css('--chat-term-below', 0);
      css('--chat-term-height', full * FALLBACK_SHARE);
      return;
    }
    const end = padTop + (block.bottom + 1) * cell + EDGE_PX;
    css('--chat-term-below', Math.max(0, full - end));
    css('--chat-term-height', (block.bottom - block.top + 1) * cell + EDGE_PX);
  };
  setInterval(fit, FIT_MS);

  const lock = bar.ownerDocument.createElement('button');
  lock.type = 'button';
  lock.className = 'chat-bar-lock';
  lock.tabIndex = -1;
  lock.addEventListener('mousedown', (event) => event.preventDefault());
  /** @param {boolean} locked */
  const setLocked = (locked) => {
    bar.dataset['locked'] = String(locked);
    lock.textContent = locked ? '🔒' : '🔓';
    lock.title = locked
      ? "Unlock the terminal's height, to drag it"
      : "Lock the terminal's height where it is";
  };
  setLocked(stored(UNLOCKED_KEY) !== '1');
  lock.addEventListener('pointerdown', (event) => event.stopPropagation());
  lock.addEventListener('dblclick', (event) => event.stopPropagation());
  lock.addEventListener('click', () => {
    const locked = bar.dataset['locked'] !== 'true';
    stored(UNLOCKED_KEY, locked ? '' : '1');
    setLocked(locked);
  });
  bar.append(lock);

  /** @type {number | null} */
  let dragged = null;
  bar.addEventListener('pointerdown', (event) => {
    if (bar.dataset['locked'] === 'true') return;
    bar.setPointerCapture(event.pointerId);
    dragged = terminal.getBoundingClientRect().height;
    event.preventDefault();
  });
  bar.addEventListener('pointermove', (event) => {
    if (dragged === null) return;
    const most = zone.getBoundingClientRect().height - LEAST_PX * 2;
    dragged = Math.max(
      LEAST_PX,
      Math.min(most, terminal.getBoundingClientRect().bottom - event.clientY),
    );
    fixed(dragged);
  });
  const end = () => {
    if (dragged !== null) stored(FIXED_KEY, String(Math.round(dragged)));
    dragged = null;
  };
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
  bar.addEventListener('dblclick', () => {
    if (bar.dataset['locked'] === 'true') return;
    stored(FIXED_KEY, '');
    fixed(null);
    fit();
  });
}
