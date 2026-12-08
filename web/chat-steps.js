// The chat's steps (web/chat.js): a run of tool calls and thoughts one after another is drawn as
// one folded line that says what they did, as "Ran 3 commands, read 2 files"; a click opens it.

/** @type {Record<string, string>} */
const KINDS = {
  Bash: 'command',
  BashOutput: 'command',
  Read: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  Write: 'write',
  Grep: 'search',
  Glob: 'search',
  WebFetch: 'fetch',
  WebSearch: 'web',
  Agent: 'agent',
  Task: 'agent',
  TodoWrite: 'todo',
};

/** The kind of a step: a tool's name, or `thinking` for a thought. @param {string} name */
export const stepKind = (name) => (name === 'thinking' ? 'think' : (KINDS[name] ?? `tool:${name}`));

/** @param {number} n @param {string} one @param {string} many */
const times = (n, one, many) => (n === 1 ? one : `${n} ${many}`);

/** @param {string} kind @param {number} n */
function phrase(kind, n) {
  switch (kind) {
    case 'command':
      return `ran ${times(n, 'a command', 'commands')}`;
    case 'read':
      return `read ${times(n, 'a file', 'files')}`;
    case 'edit':
      return `edited ${times(n, 'a file', 'files')}`;
    case 'write':
      return `wrote ${times(n, 'a file', 'files')}`;
    case 'search':
      return `searched ${times(n, 'once', 'times')}`;
    case 'fetch':
      return `fetched ${times(n, 'a page', 'pages')}`;
    case 'web':
      return `searched the web ${times(n, 'once', 'times')}`;
    case 'agent':
      return `ran ${times(n, 'an agent', 'agents')}`;
    case 'todo':
      return 'updated the plan';
    case 'think':
      return 'thought';
    default: {
      const name = kind.slice('tool:'.length);
      return n === 1 ? `used ${name}` : `used ${name} ${n} times`;
    }
  }
}

/** What a run of steps did, its kinds in the order they first came. @param {string[]} kinds */
export function stepsPhrase(kinds) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const text = [...counts].map(([kind, n]) => phrase(kind, n)).join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
