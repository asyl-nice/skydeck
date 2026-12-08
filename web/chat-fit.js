// The chat view's terminal fit: which rows at the bottom of a Claude Code screen are its input
// block — the prompt box with the line above it that says what Claude is doing, or a menu
// (a permission, a question, the exit dialog) — so that only they are shown under the chat.
// Pure: it reads the screen's rows as text (xterm.js `translateToString`, top to bottom).

/** The fewest rows shown, so that a one-line prompt box and its rules always fit. */
export const LEAST_ROWS = 4;
/** How far above the prompt box's upper rule a spinner or status line is looked for. */
const STATUS_REACH = 3;
const SPINNERS = '✻✶✳✢✽·*';

/**
 * A horizontal rule of Claude Code: a line that starts with `─` (or `▔`, `━`, `╭`) and is mostly
 * made of them — the prompt box's rules may carry a label (`──── name ─`).
 * @param {string} line
 * @returns {boolean}
 */
export function isRule(line) {
  const text = line.trim();
  if (text.length < 8 || !/^[─━▔╭]{3}/u.test(text)) {
    return false;
  }
  const drawn = [...text].filter((c) => '─━▔╭╮'.includes(c)).length;
  return drawn >= [...text].length * 0.6;
}

/**
 * The first and last rows of the input block, or null when the screen shows none (a shell,
 * another program, a dialog this does not know): then the caller shows the terminal as before.
 * @param {readonly string[]} rows
 * @returns {{ top: number, bottom: number } | null}
 */
export function inputBlock(rows) {
  let bottom = rows.length - 1;
  while (bottom >= 0 && (rows[bottom] ?? '').trim() === '') {
    bottom -= 1;
  }
  if (bottom < 0) {
    return null;
  }
  let prompt = -1;
  for (let i = bottom; i >= 0; i -= 1) {
    if ((rows[i] ?? '').trimStart().startsWith('❯')) {
      prompt = i;
      break;
    }
  }
  /** @param {number} from */
  const ruleAbove = (from) => {
    for (let i = from; i >= 0; i -= 1) {
      if (isRule(rows[i] ?? '')) {
        return i;
      }
    }
    return -1;
  };
  let top = ruleAbove(prompt >= 0 ? prompt - 1 : bottom);
  if (top < 0) {
    return null;
  }
  for (let i = top - 1; i >= Math.max(0, top - STATUS_REACH); i -= 1) {
    const text = (rows[i] ?? '').trim();
    if (text === '') {
      continue;
    }
    if (SPINNERS.includes([...text][0] ?? '')) {
      top = i;
    }
    break;
  }
  return { top, bottom };
}

/**
 * The rows to show for a screen of `rows`: the input block held to LEAST_ROWS and to `most`
 * (grown upwards, then cut from the top), or null to show the terminal as before.
 * @param {readonly string[]} rows
 * @param {number} most
 * @returns {{ top: number, bottom: number } | null}
 */
export function fitRows(rows, most) {
  const block = inputBlock(rows);
  if (block === null) {
    return null;
  }
  const limit = Math.max(LEAST_ROWS, Math.floor(most));
  let { top } = block;
  const { bottom } = block;
  if (bottom - top + 1 < LEAST_ROWS) {
    top = Math.max(0, bottom - LEAST_ROWS + 1);
  }
  if (bottom - top + 1 > limit) {
    top = bottom - limit + 1;
  }
  return { top, bottom };
}
