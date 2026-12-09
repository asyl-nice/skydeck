// The chat view: a session's transcript as messages, read when a page asks (act `chat`). Held in
// memory only, per transcript file, and dropped with the least recently read file (principle 4:
// nothing of it is stored, logged or written). Read-only (principle 2). Images stay in the file:
// a message names them, and `image` reads one when the page shows it.
import type { Files } from '../platform/types.ts';
import { sanitizeLines } from '../text/sanitize.ts';
import type { ChatMessage, ChatPayload } from '../window/protocol.ts';

export type { ChatMessage, ChatPayload };

export const MAX_TEXT = 8000;
/** On a first read or a reset, only the last ones are sent; `earlier` counts the rest. */
export const MAX_SENT = 400;
const MAX_FILES = 8;
/** A first read takes only the last bytes of a long transcript, so that it is short (the server
 *  is one thread: its terminals wait while it reads) and the memory it keeps is bounded. */
export const TAIL_BYTES = 8 * 1024 * 1024;
const READ_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const NEWLINE = 0x0a;
const SUMMARY_KEYS = [
  'command',
  'file_path',
  'path',
  'pattern',
  'url',
  'query',
  'description',
  'skill',
  'prompt',
];
const NOTICE =
  /^<(task-notification|teammate-message|agent-message)|^Another Claude session sent a message/;
const FROM = /<(?:teammate|agent)-message (?:teammate_id|from)="([^"]+)"/;
const PLACEHOLDERS = /\[Image #\d+\]\n?|\[image\]\n?/g;

type Body = Omit<ChatMessage, 'id' | 'v' | 'ts'>;
type Record_ = Record<string, unknown>;

export interface ChatEntry {
  epoch: string;
  offset: number;
  /** The first read began after the start of the file (TAIL_BYTES). */
  cut: boolean;
  version: number;
  messages: ChatMessage[];
  tools: Map<string, ChatMessage>;
  seen: Set<string>;
  /** Record uuid → its line's bytes [start, end). */
  imageRows: Map<string, [number, number]>;
}

const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const rec = (value: unknown): Record_ | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record_) : null;
const truthy = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== false && value !== 0 && value !== '';

function clip(text: string): { text: string; more: number } {
  const clean = sanitizeLines(text);
  return clean.length > MAX_TEXT
    ? { text: clean.slice(0, MAX_TEXT), more: clean.length - MAX_TEXT }
    : { text: clean, more: 0 };
}

function tag(text: string, name: string): string | null {
  const match = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text);
  return match === null ? null : (match[1] ?? '').trim();
}

function blocksText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content) {
    const b = rec(block);
    const part = b?.type === 'text' ? str(b.text) : b?.type === 'image' ? '[image]' : null;
    if (part !== null && part !== '') parts.push(part);
  }
  return parts.join('\n');
}

export function toolSummary(input: unknown): string {
  const o = rec(input);
  if (o === null) return '';
  const key =
    SUMMARY_KEYS.find((k) => typeof o[k] === 'string') ??
    Object.keys(o).find((k) => typeof o[k] === 'string');
  if (key === undefined) return '';
  const first = (o[key] as string).split('\n')[0] ?? '';
  return sanitizeLines(first.slice(0, 160));
}

const msg = (
  role: ChatMessage['role'],
  kind: ChatMessage['kind'],
  text: string,
  detail?: string,
): Body => ({
  role,
  kind,
  text: clip(text).text,
  ...(detail === undefined ? {} : { detail: clip(detail).text }),
});

const userText = (text: string): Body => {
  const { text: t, more } = clip(text);
  return { role: 'user', text: t, ...(more > 0 ? { more } : {}) };
};

/** A user record's text as a message, or null for one the view does not show. */
export function classifyUser(record: Record_, text: string): Body | null {
  if (truthy(record.isMeta)) return null;
  if (truthy(record.isCompactSummary))
    return msg('system', 'compact', 'Conversation compacted', text);
  const origin = rec(record.origin);
  const kind = origin?.kind;
  const command = tag(text, 'command-name');
  if (command !== null && command !== '') {
    const args = tag(text, 'command-args');
    const ran = msg(
      'system',
      'command',
      [command, args].filter((s) => s !== null && s !== '').join(' '),
    );
    return kind === 'human' ? { ...ran, typed: true } : ran;
  }
  if (kind === 'human') return userText(text);
  if (truthy(kind)) {
    const summary = tag(text, 'summary');
    const name = str(origin?.name);
    const label =
      summary !== null && summary !== ''
        ? summary
        : name !== null && name !== ''
          ? `message from ${name}`
          : String(kind);
    return msg('system', 'notice', label, text);
  }
  if (text.startsWith('<local-command-stdout>')) {
    const output = sanitizeLines(tag(text, 'local-command-stdout') ?? '');
    return output.length > 0 ? msg('system', 'output', output) : null;
  }
  const bash = tag(text, 'bash-input');
  if (bash !== null) return userText(`! ${bash}`);
  if (text.startsWith('<bash-stdout>')) {
    const output = sanitizeLines(
      [tag(text, 'bash-stdout'), tag(text, 'bash-stderr')]
        .filter((s) => s !== null && s !== '')
        .join('\n'),
    );
    return msg('system', 'output', output.length > 0 ? output : '(no output)');
  }
  if (text.startsWith('[Request interrupted')) return msg('system', 'interrupted', 'interrupted');
  if (NOTICE.test(text)) {
    const from = FROM.exec(text);
    const summary = tag(text, 'summary');
    const label =
      summary !== null && summary !== ''
        ? summary
        : from !== null
          ? `message from ${from[1]}`
          : 'notification';
    return msg('system', 'notice', label, text);
  }
  return userText(text);
}

function timestamp(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function imagesOf(content: unknown): number[] {
  if (!Array.isArray(content)) return [];
  const at: number[] = [];
  content.forEach((block, i) => {
    if (rec(block)?.type === 'image') at.push(i);
  });
  return at;
}

function add(entry: ChatEntry, id: string, ts: number | null, body: Body): ChatMessage {
  const message: ChatMessage = { id, v: ++entry.version, ts, ...body };
  entry.messages.push(message);
  return message;
}

function withImages(
  entry: ChatEntry,
  body: Body,
  uuid: string,
  content: unknown,
  line: [number, number],
): Body {
  const images = imagesOf(content);
  if (body.role !== 'user' || images.length === 0) return body;
  entry.imageRows.set(uuid, line);
  return { ...body, row: uuid, images };
}

/** Folds one transcript record into the entry; `line` is its bytes in the file. */
export function foldRecord(entry: ChatEntry, record: Record_, line: [number, number]): void {
  const uuid = str(record.uuid);
  if (uuid === null || uuid === '' || entry.seen.has(uuid)) return;
  entry.seen.add(uuid);
  if (truthy(record.isSidechain)) return;
  const ts = timestamp(record.timestamp);
  const type = record.type;

  if (type === 'system' && record.subtype === 'compact_boundary') {
    add(entry, uuid, ts, { role: 'system', kind: 'compact', text: 'Conversation compacted' });
    return;
  }
  const warning = str(record.content);
  if (
    type === 'system' &&
    record.subtype === 'informational' &&
    record.level === 'warning' &&
    warning
  ) {
    const [first = '', rest] = warning.split(/\n([\s\S]*)/);
    add(entry, uuid, ts, { ...msg('system', 'notice', first, rest), typed: true });
    return;
  }

  const message = rec(record.message);
  if (type === 'assistant' && Array.isArray(message?.content)) {
    (message.content as unknown[]).forEach((block, i) => {
      const b = rec(block);
      if (b === null) return;
      const id = `${uuid}:${i}`;
      const text = str(b.text);
      const thinking = str(b.thinking);
      if (b.type === 'text' && text !== null && text.trim() !== '') {
        const error = truthy(record.isApiErrorMessage);
        const { text: t, more } = clip(text);
        add(entry, id, ts, {
          role: error ? 'system' : 'agent',
          ...(error ? { kind: 'error' as const } : {}),
          text: t,
          ...(more > 0 ? { more } : {}),
        });
      } else if (b.type === 'thinking' && thinking !== null && thinking.trim() !== '') {
        const { text: t, more } = clip(thinking);
        add(entry, id, ts, { role: 'thinking', text: t, ...(more > 0 ? { more } : {}) });
      } else if (b.type === 'tool_use') {
        const name = str(b.name) ?? '';
        const raw = b.input;
        const command = str(rec(raw)?.command);
        const input =
          name === 'Bash' && command !== null
            ? command
            : !('input' in b)
              ? ''
              : JSON.stringify(raw, null, 2);
        const { text: t, more } = clip(input);
        const questions = name === 'AskUserQuestion' ? rec(raw)?.questions : undefined;
        const description = name === 'Bash' ? str(rec(raw)?.description) : null;
        const summary = Array.isArray(questions)
          ? sanitizeLines(questions.map((q) => str(rec(q)?.question) ?? '').join(' · '))
          : description !== null && description.trim() !== ''
            ? sanitizeLines(description.split('\n')[0]?.slice(0, 160) ?? '')
            : toolSummary(raw);
        const tool = add(entry, str(b.id) ?? id, ts, {
          role: 'tool',
          name: sanitizeLines(name),
          summary,
          input: t,
          ...(more > 0 ? { inputMore: more } : {}),
          result: null,
        });
        entry.tools.set(tool.id, tool);
      }
    });
    return;
  }

  if (type === 'attachment') {
    const a = rec(record.attachment);
    if (a?.type !== 'queued_command') return;
    const prompt = blocksText(a.prompt);
    if (prompt.trim() === '') return;
    let origin = rec(a.origin);
    const mode = str(a.commandMode);
    if (origin === null && mode !== null && mode !== '' && mode !== 'prompt')
      origin = { kind: mode };
    const body = classifyUser(
      origin === null ? {} : { origin },
      prompt.replace(PLACEHOLDERS, '').trim(),
    );
    if (body === null) return;
    add(entry, uuid, ts, withImages(entry, body, uuid, a.prompt, line));
    return;
  }

  if (type !== 'user') return;
  const content = message?.content;
  const blocks = Array.isArray(content)
    ? (content as unknown[])
    : [{ type: 'text', text: content }];
  const texts: string[] = [];
  for (const block of blocks) {
    const b = rec(block);
    if (b?.type === 'tool_result') {
      const tool = entry.tools.get(str(b.tool_use_id) ?? '');
      if (tool === undefined) continue;
      const { text: t, more } = clip(blocksText(b.content));
      tool.result = t;
      if (more > 0) tool.resultMore = more;
      tool.isError = truthy(b.is_error);
      tool.v = ++entry.version;
    } else if (b?.type === 'text' && typeof b.text === 'string') {
      texts.push(b.text);
    }
  }
  const joined = texts.join('\n').replace(PLACEHOLDERS, '').trim();
  const hasImage = blocks.some((b) => rec(b)?.type === 'image');
  const body: Body | null =
    joined.length > 0 ? classifyUser(record, joined) : hasImage ? { role: 'user', text: '' } : null;
  if (body === null) return;
  add(entry, uuid, ts, withImages(entry, body, uuid, content, line));
}

export interface Chats {
  /** What changed since `since` in the entry `epoch`, or all (the last MAX_SENT) when `epoch` is
   *  not the file's. null when the file is gone. Throws what `Files` throws. */
  read(path: string, epoch: string | null, since: number): ChatPayload | null;
  /** An image block of a record the entry has read, as a data URL; null when there is none. */
  image(path: string, row: string, index: number): string | null;
}

export function newEntry(epoch: string): ChatEntry {
  return {
    epoch,
    offset: 0,
    cut: false,
    version: 0,
    messages: [],
    tools: new Map(),
    seen: new Set(),
    imageRows: new Map(),
  };
}

export function createChats(files: Files): Chats {
  const cache = new Map<string, ChatEntry>();
  let epochs = 0;

  const endsALine = (path: string, offset: number): boolean => {
    if (offset === 0) return true;
    const byte = files.readBytes(path, offset - 1, offset);
    return byte.length === 1 && byte[0] === NEWLINE;
  };

  function load(path: string): ChatEntry | null {
    const info = files.stat(path);
    if (info === null || info.kind !== 'file') {
      cache.delete(path);
      return null;
    }
    let entry = cache.get(path);
    cache.delete(path);
    if (entry === undefined || info.size < entry.offset || !endsALine(path, entry.offset)) {
      entry = newEntry(`${++epochs}`);
      if (info.size > TAIL_BYTES) {
        let at = info.size - TAIL_BYTES;
        entry.offset = info.size;
        while (at < info.size) {
          const piece = files.readBytes(path, at, Math.min(info.size, at + READ_BYTES));
          const newline = piece.indexOf(NEWLINE);
          if (newline !== -1) {
            entry.offset = at + newline + 1;
            break;
          }
          if (piece.length === 0) break;
          at += piece.length;
        }
        entry.cut = true;
      }
    }
    cache.set(path, entry);
    while (cache.size > MAX_FILES) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    const utf8 = new TextDecoder();
    let pending = new Uint8Array(0);
    let pendingAt = entry.offset;
    for (let offset = entry.offset; offset < info.size;) {
      const bytes = files.readBytes(path, offset, Math.min(offset + READ_BYTES, info.size));
      if (bytes.length === 0) break;
      const joined = new Uint8Array(pending.length + bytes.length);
      joined.set(pending);
      joined.set(bytes, pending.length);
      let from = 0;
      for (let end = joined.indexOf(NEWLINE); end !== -1; end = joined.indexOf(NEWLINE, from)) {
        if (end > from) {
          let record: Record_ | null = null;
          try {
            record = rec(JSON.parse(utf8.decode(joined.subarray(from, end))));
          } catch {
            record = null;
          }
          if (record !== null) foldRecord(entry, record, [pendingAt + from, pendingAt + end]);
        }
        from = end + 1;
      }
      entry.offset = pendingAt + from;
      pending = joined.slice(from);
      pendingAt = entry.offset;
      offset += bytes.length;
    }
    return entry;
  }

  return {
    read(path, epoch, since) {
      const entry = load(path);
      if (entry === null) return null;
      const reset = epoch !== entry.epoch;
      const changed = reset ? entry.messages : entry.messages.filter((m) => m.v > since);
      const messages = reset ? changed.slice(-MAX_SENT) : changed;
      return {
        epoch: entry.epoch,
        version: entry.version,
        reset,
        earlier: reset ? changed.length - messages.length : 0,
        cut: reset && entry.cut,
        messages: messages.map((m) => ({ ...m })),
      };
    },
    image(path, row, index) {
      const entry = cache.get(path);
      const line = entry?.imageRows.get(row);
      if (line === undefined || line[1] - line[0] > MAX_IMAGE_BYTES) return null;
      let record: Record_ | null;
      try {
        record = rec(JSON.parse(new TextDecoder().decode(files.readBytes(path, line[0], line[1]))));
      } catch {
        return null;
      }
      if (record?.uuid !== row) return null;
      const content = rec(record.message)?.content ?? rec(record.attachment)?.prompt;
      const block = Array.isArray(content) ? rec(content[index]) : null;
      const source = rec(block?.source);
      const type = str(source?.media_type) ?? '';
      const data = str(source?.data);
      if (source?.type !== 'base64' || !/^image\/(png|jpeg|gif|webp)$/.test(type) || data === null)
        return null;
      if (!/^[A-Za-z0-9+/=\s]*$/.test(data)) return null;
      return `data:${type};base64,${data.replace(/\s/g, '')}`;
    },
  };
}
