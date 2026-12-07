// The chat view's Markdown: a small subset (fenced code, headings, lists, quotes, tables,
// paragraphs; inline code, bold, italic, links) parsed into a plain tree, then built into
// elements with text nodes only, so that nothing in a transcript becomes markup. Pure but `build`.

/**
 * @typedef {{ t: 'text' | 'code', s: string }
 *   | { t: 'b' | 'i', c: Inline[] }
 *   | { t: 'a', href: string, c: Inline[] }} Inline
 * @typedef {{ t: 'p' | 'li', c: Inline[] }
 *   | { t: 'h', level: number, c: Inline[] }
 *   | { t: 'pre', lang: string, s: string }
 *   | { t: 'ul' | 'ol' | 'quote', c: Block[] }
 *   | { t: 'table', head: Inline[][], rows: Inline[][][] }} Block
 */

const LINK = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/;
const BARE = /^https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/;
const FENCE = /^\s*(```+|~~~+)\s*([\w+-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/**
 * @param {string} text
 * @returns {Inline[]}
 */
export function inline(text) {
  /** @type {Inline[]} */
  const out = [];
  let plain = '';
  const flush = () => {
    if (plain !== '') {
      out.push({ t: 'text', s: plain });
      plain = '';
    }
  };
  for (let i = 0; i < text.length;) {
    const rest = text.slice(i);
    const ch = text[i];
    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        out.push({ t: 'code', s: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (rest.startsWith('**') || rest.startsWith('__')) {
      const mark = rest.slice(0, 2);
      const end = text.indexOf(mark, i + 2);
      if (end > i + 2) {
        flush();
        out.push({ t: 'b', c: inline(text.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    if (
      (ch === '*' || ch === '_') &&
      /\S/.test(text[i + 1] ?? '') &&
      (ch === '*' || !/\w/.test(text[i - 1] ?? ''))
    ) {
      const end = text.indexOf(ch, i + 1);
      if (
        end > i + 1 &&
        /\S/.test(text[end - 1] ?? '') &&
        (ch === '*' || !/\w/.test(text[end + 1] ?? ''))
      ) {
        flush();
        out.push({ t: 'i', c: inline(text.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    if (ch === '[') {
      const link = LINK.exec(rest);
      if (link !== null) {
        flush();
        out.push({ t: 'a', href: link[2] ?? '', c: inline(link[1] ?? '') });
        i += link[0].length;
        continue;
      }
    }
    if (ch === 'h' && !/\w/.test(text[i - 1] ?? '')) {
      const bare = BARE.exec(rest);
      if (bare !== null) {
        flush();
        out.push({ t: 'a', href: bare[0], c: [{ t: 'text', s: bare[0] }] });
        i += bare[0].length;
        continue;
      }
    }
    plain += ch;
    i += 1;
  }
  flush();
  return out;
}

/** @param {string} line */
const cells = (line) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => inline(cell.trim()));

/**
 * @param {string} text
 * @returns {Block[]}
 */
export function blocks(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  /** @type {Block[]} */
  const out = [];
  /** @type {string[]} */
  let para = [];
  const flush = () => {
    if (para.length > 0) {
      out.push({ t: 'p', c: inline(para.join('\n')) });
      para = [];
    }
  };
  for (let i = 0; i < lines.length;) {
    const line = lines[i] ?? '';
    const fence = FENCE.exec(line);
    if (fence !== null) {
      flush();
      const close = fence[1] ?? '```';
      const body = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith(close)) {
        body.push(lines[i] ?? '');
        i += 1;
      }
      out.push({ t: 'pre', lang: fence[2] ?? '', s: body.join('\n') });
      i += 1;
      continue;
    }
    if (line.trim() === '') {
      flush();
      i += 1;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      flush();
      out.push({ t: 'h', level: (heading[1] ?? '#').length, c: inline(heading[2] ?? '') });
      i += 1;
      continue;
    }
    if (line.includes('|') && TABLE_RULE.test(lines[i + 1] ?? '')) {
      flush();
      const head = cells(line);
      const rows = [];
      i += 2;
      while (i < lines.length && (lines[i] ?? '').includes('|') && (lines[i] ?? '').trim() !== '') {
        rows.push(cells(lines[i] ?? ''));
        i += 1;
      }
      out.push({ t: 'table', head, rows });
      continue;
    }
    const pattern = BULLET.test(line) ? BULLET : NUMBERED.test(line) ? NUMBERED : null;
    if (pattern !== null) {
      flush();
      /** @type {{ t: 'li', c: Inline[] }[]} */
      const items = [];
      while (i < lines.length && pattern.test(lines[i] ?? '')) {
        const item = {
          t: /** @type {const} */ ('li'),
          c: inline(pattern.exec(lines[i] ?? '')?.[1] ?? ''),
        };
        items.push(item);
        i += 1;
        while (
          i < lines.length &&
          /^\s{2,}\S/.test(lines[i] ?? '') &&
          !BULLET.test(lines[i] ?? '') &&
          !NUMBERED.test(lines[i] ?? '')
        ) {
          item.c.push({ t: 'text', s: '\n' }, ...inline((lines[i] ?? '').trim()));
          i += 1;
        }
      }
      out.push({ t: pattern === BULLET ? 'ul' : 'ol', c: items });
      continue;
    }
    if (QUOTE.test(line)) {
      flush();
      const body = [];
      while (i < lines.length && QUOTE.test(lines[i] ?? '')) {
        body.push(QUOTE.exec(lines[i] ?? '')?.[1] ?? '');
        i += 1;
      }
      out.push({ t: 'quote', c: blocks(body.join('\n')) });
      continue;
    }
    para.push(line);
    i += 1;
  }
  flush();
  return out;
}

/**
 * The tree as elements of `doc`; a link calls `open` with its address.
 * @param {Document} doc
 * @param {string} text
 * @param {(href: string) => void} open
 * @returns {DocumentFragment}
 */
export function build(doc, text, open) {
  /** @param {string} tag @param {string} [className] */
  const el = (tag, className) => {
    const node = doc.createElement(tag);
    if (className !== undefined) node.className = className;
    return node;
  };
  /** @param {Inline[]} parts @returns {Node[]} */
  const ins = (parts) =>
    parts.map((part) => {
      switch (part.t) {
        case 'text':
          return doc.createTextNode(part.s);
        case 'code': {
          const code = el('code');
          code.textContent = part.s;
          return code;
        }
        case 'b':
        case 'i': {
          const node = el(part.t === 'b' ? 'strong' : 'em');
          node.append(...ins(part.c));
          return node;
        }
        case 'a': {
          const a = /** @type {HTMLAnchorElement} */ (el('a'));
          a.href = part.href;
          a.title = part.href;
          a.addEventListener('click', (event) => {
            event.preventDefault();
            open(part.href);
          });
          a.append(...ins(part.c));
          return a;
        }
      }
    });
  /** @param {Block[]} list @returns {Node[]} */
  const bls = (list) =>
    list.map((block) => {
      switch (block.t) {
        case 'p':
        case 'li': {
          const node = el(block.t);
          node.append(...ins(block.c));
          return node;
        }
        case 'h': {
          const node = el(`h${Math.min(block.level + 2, 6)}`);
          node.append(...ins(block.c));
          return node;
        }
        case 'pre': {
          const pre = el('pre');
          const code = el('code');
          code.textContent = block.s;
          pre.append(code);
          return pre;
        }
        case 'ul':
        case 'ol':
        case 'quote': {
          const node = el(block.t === 'quote' ? 'blockquote' : block.t);
          node.append(...bls(block.c));
          return node;
        }
        case 'table': {
          const table = el('table');
          const head = el('tr');
          for (const cell of block.head) {
            const th = el('th');
            th.append(...ins(cell));
            head.append(th);
          }
          table.append(head);
          for (const row of block.rows) {
            const tr = el('tr');
            for (const cell of row) {
              const td = el('td');
              td.append(...ins(cell));
              tr.append(td);
            }
            table.append(tr);
          }
          return table;
        }
      }
    });
  const fragment = doc.createDocumentFragment();
  fragment.append(...bls(blocks(text)));
  return fragment;
}
