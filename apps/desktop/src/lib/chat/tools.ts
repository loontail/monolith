// How a tool call reads in the chat (docs/design/chat-structured.md 5): a verb plus a
// target ("Read src/lib.rs", "Ran cargo test", "Edited session.rs +3 −1"), its result cut
// to a preview with "Show more", and which rows fold into one group. Everything is text.

import { diffCounts, editDiffs, type DiffCounts, type EditDiff } from '$lib/cards/diff';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type { Value } from '$lib/ipc/client';
import type { ToolKind, ToolResult } from './events';

type Obj = Record<string, Value>;
const obj = (v: Value | undefined): Obj | null =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v) ? v : null;
const str = (v: Value | undefined): string | null => (typeof v === 'string' && v !== '' ? v : null);

export type ToolPhase = 'running' | 'done' | 'failed';

export interface ToolLike {
  name: string;
  kind: ToolKind;
  input: Value;
  phase: ToolPhase;
  result: ToolResult | null;
  mcpServer: string | null;
}

export interface ToolView {
  /** The verb, in the tense of the phase. */
  verb: MessageKey;
  /** What it acted on (a path, a command, a pattern, an address), shown as code. */
  target: string;
  /** The full target for the tooltip (an absolute path, a multi-line command). */
  title: string;
  /** Muted text after the target ("in 12 files", the MCP server). */
  note: { key: MessageKey; count?: number; name?: string; total?: number } | null;
  /** Lines added and removed, for edits and writes. */
  counts: DiffCounts | null;
}

const firstLine = (text: string): string => {
  const line = text.split(/\r?\n/u).find((l) => l.trim() !== '') ?? '';
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
};

/** A path relative to the chat's folder when it is inside it, with forward slashes. */
export function relativePath(path: string, cwd: string | null): string {
  const p = path.replace(/\\/gu, '/');
  if (!cwd) return p;
  const base = cwd.replace(/\\/gu, '/').replace(/\/+$/u, '');
  if (base && p.toLowerCase().startsWith(`${base.toLowerCase()}/`)) return p.slice(base.length + 1);
  return p;
}

/** The last part of a path. */
export function baseName(path: string): string {
  const parts = path.replace(/\\/gu, '/').split('/').filter(Boolean);
  return parts.at(-1) ?? path;
}

const VERBS: Readonly<Record<string, [MessageKey, MessageKey]>> = {
  read: ['tool.read.running', 'tool.read.done'],
  edit: ['tool.edit.running', 'tool.edit.done'],
  write: ['tool.write.running', 'tool.write.done'],
  bash: ['tool.bash.running', 'tool.bash.done'],
  grep: ['tool.grep.running', 'tool.grep.done'],
  glob: ['tool.glob.running', 'tool.glob.done'],
  fetch: ['tool.fetch.running', 'tool.fetch.done'],
  webSearch: ['tool.webSearch.running', 'tool.webSearch.done'],
  todo: ['tool.todo.running', 'tool.todo.done'],
  mcp: ['tool.mcp.running', 'tool.mcp.done'],
  other: ['tool.other.running', 'tool.other.done'],
};

function verbOf(key: keyof typeof VERBS, phase: ToolPhase): MessageKey {
  const pair = VERBS[key] ?? VERBS.other;
  return (pair as [MessageKey, MessageKey])[phase === 'running' ? 0 : 1];
}

/** Distinct files in a search result: `path:line:` lines, else one path per line. */
export function resultFileCount(text: string): number {
  const lines = text.split(/\r?\n/u).filter((l) => l.trim() !== '');
  if (lines.length === 0) return 0;
  if (/^(no files found|no matches found)/iu.test(lines[0] ?? '')) return 0;
  const paths = new Set<string>();
  for (const line of lines) {
    const m = /^(.+?):\d+[:-]/u.exec(line);
    paths.add(m ? (m[1] as string) : line.trim());
  }
  return paths.size;
}

/** The diffs an edit or a write proposes (Edit, MultiEdit, Write), or null. */
export function toolDiffs(tool: Pick<ToolLike, 'name' | 'kind' | 'input'>): EditDiff[] | null {
  if (tool.kind !== 'edit' && tool.kind !== 'write') return null;
  return editDiffs(tool.name, tool.input);
}

export function totalCounts(diffs: readonly EditDiff[]): DiffCounts {
  let added = 0;
  let removed = 0;
  for (const d of diffs) {
    const c = diffCounts(d.lines);
    added += c.added;
    removed += c.removed;
  }
  return { added, removed };
}

/** The MCP tool's own name: `mcp__server__tool` -> `tool`. */
export function mcpToolName(name: string): string {
  const parts = name.split('__');
  return parts.length >= 3 ? parts.slice(2).join('__') : name;
}

export function mcpServerName(name: string, server: string | null): string {
  if (server) return server;
  const parts = name.split('__');
  return parts.length >= 3 ? (parts[1] ?? '') : '';
}

export function toolView(tool: ToolLike, cwd: string | null, diffs: EditDiff[] | null = null): ToolView {
  const f = obj(tool.input) ?? {};
  const path = str(f.file_path) ?? str(f.notebook_path) ?? str(f.path);
  const view = (
    key: keyof typeof VERBS,
    target: string,
    title = target,
    note: ToolView['note'] = null,
  ): ToolView => ({
    verb: verbOf(key, tool.phase),
    target,
    title,
    note,
    counts: null,
  });
  switch (tool.kind) {
    case 'read':
      return view('read', path ? relativePath(path, cwd) : tool.name, path ?? tool.name);
    case 'edit':
    case 'write': {
      const v = view(tool.kind, path ? relativePath(path, cwd) : tool.name, path ?? tool.name);
      return { ...v, counts: diffs ? totalCounts(diffs) : null };
    }
    case 'bash': {
      const command = str(f.command) ?? '';
      return view('bash', firstLine(command) || tool.name, command || tool.name);
    }
    case 'search': {
      if (tool.name === 'Glob') {
        const pattern = str(f.pattern) ?? '';
        const files = tool.phase === 'done' && tool.result ? resultFileCount(tool.result.text) : null;
        return view(
          'glob',
          pattern,
          pattern,
          files === null
            ? null
            : { key: files === 1 ? 'tool.note.found.one' : 'tool.note.found', count: files },
        );
      }
      const pattern = str(f.pattern) ?? str(f.query) ?? path ?? tool.name;
      const files = tool.phase === 'done' && tool.result ? resultFileCount(tool.result.text) : null;
      return view(
        'grep',
        pattern,
        pattern,
        files === null
          ? null
          : { key: files === 1 ? 'tool.note.inFiles.one' : 'tool.note.inFiles', count: files },
      );
    }
    case 'web': {
      if (tool.name === 'WebSearch') {
        const query = str(f.query) ?? '';
        return view('webSearch', query, query);
      }
      const url = str(f.url) ?? '';
      let host = url;
      try {
        host = new URL(url).host || url;
      } catch {
        // not an address: shown as given
      }
      return view('fetch', host, url);
    }
    case 'todo': {
      const todos = Array.isArray(f.todos) ? f.todos : [];
      const done = todos.filter((x) => obj(x)?.status === 'completed').length;
      return view(
        'todo',
        '',
        '',
        todos.length ? { key: 'tool.note.todos', count: done, total: todos.length } : null,
      );
    }
    case 'mcp': {
      const server = mcpServerName(tool.name, tool.mcpServer);
      return view(
        'mcp',
        mcpToolName(tool.name),
        tool.name,
        server ? { key: 'tool.note.mcp', name: server } : null,
      );
    }
    default:
      return view('other', tool.name, tool.name);
  }
}

/** Reads and searches that follow each other fold into one row (spec 5). */
export function isGroupable(kind: ToolKind): boolean {
  return kind === 'read' || kind === 'search';
}

/** Lines of a result shown before "Show more". */
export const PREVIEW_LINES = 14;
export const PREVIEW_CHARS = 2400;

export interface Preview {
  text: string;
  /** More text exists than the preview shows. */
  more: boolean;
  lines: number;
}

export function preview(text: string, lines = PREVIEW_LINES, chars = PREVIEW_CHARS): Preview {
  const all = text.replace(/\r\n?/gu, '\n').replace(/\n+$/u, '');
  const split = all.split('\n');
  let shown = split.slice(0, lines).join('\n');
  if (shown.length > chars) shown = shown.slice(0, chars);
  return { text: shown, more: shown.length < all.length, lines: split.length };
}

/** The input worth showing when a row expands (the command, the query, or JSON). */
export function inputText(tool: Pick<ToolLike, 'kind' | 'name' | 'input'>): { text: string; json: boolean } {
  const f = obj(tool.input);
  if (tool.kind === 'bash') {
    const command = str(f?.command);
    if (command) return { text: command, json: false };
  }
  try {
    return { text: JSON.stringify(tool.input ?? null, null, 2) ?? 'null', json: true };
  } catch {
    return { text: String(tool.input), json: false };
  }
}
