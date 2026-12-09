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

/** An MCP tool's server (`mcp__agent-bridge__inbox` → `agent-bridge`), else the name. @param {string} name */
const toolName = (name) => /^mcp__(.+?)__/.exec(name)?.[1] ?? name;

/** The kind of a step: a tool's name, or `thinking` for a thought. @param {string} name */
export const stepKind = (name) =>
  name === 'thinking' ? 'think' : (KINDS[name] ?? `tool:${toolName(name)}`);

/** @param {unknown} text */
const lineCount = (text) =>
  typeof text === 'string' && text !== '' ? text.replace(/\n$/, '').split('\n').length : 0;

/** @param {string} path */
const baseName = (path) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/**
 * One step as Claude's app writes it: a verb, what it acted on, and for a file it wrote the lines
 * it added and removed (read from the call's input, when the input came whole).
 * @param {string} name the tool's name, or `thinking`
 * @param {string} summary the server's one line of the call
 * @param {string} input the call's input as the server sent it (JSON, or Bash's command)
 * @returns {{ verb: string, object: string, added: number, removed: number }}
 */
export function stepLine(name, summary, input) {
  /** @type {Record<string, unknown>} */
  let o = {};
  try {
    const parsed = JSON.parse(input);
    if (typeof parsed === 'object' && parsed !== null) o = parsed;
  } catch {
    // Bash's command, or an input cut short: no counts
  }
  const path = o['file_path'] ?? o['notebook_path'];
  const file = typeof path === 'string' ? baseName(path) : baseName(summary);
  const line = (verb = '', object = summary, added = 0, removed = 0) => ({
    verb,
    object,
    added,
    removed,
  });
  switch (name) {
    case 'thinking':
      return line('Thought', '');
    case 'Write':
      return line('Created', file, lineCount(o['content']));
    case 'Edit':
      return line('Edited', file, lineCount(o['new_string']), lineCount(o['old_string']));
    case 'MultiEdit': {
      const edits = Array.isArray(o['edits']) ? o['edits'] : [];
      return line(
        'Edited',
        file,
        edits.reduce((n, e) => n + lineCount(e?.new_string), 0),
        edits.reduce((n, e) => n + lineCount(e?.old_string), 0),
      );
    }
    case 'NotebookEdit':
      return line('Edited', file);
    case 'Read':
      return line('Read', file);
    case 'Grep':
      return line('Searched for', summary);
    case 'Glob':
      return line('Found', summary);
    case 'WebFetch':
      return line('Fetched', summary);
    case 'WebSearch':
      return line('Searched the web for', summary);
    case 'TodoWrite':
      return line('Updated the plan', '');
    case 'Skill':
      return line('Used the skill', summary);
    case 'Bash':
    case 'Agent':
    case 'Task':
      return line('', summary);
    default:
      return line('Used', toolName(name));
  }
}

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
