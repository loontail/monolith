// What a call's window shows (components/chat/rows/ToolWindow.svelte): its name in the title bar,
// what it acted on, and inside what it did, by its kind: a file viewer with the lines a Read showed,
// an editor with an edit's change, a terminal with a command and its output, a search's hits, a
// page or a web search's links, a checklist, an agent, a server's call with its arguments. Long
// content is cut at a few lines and shown whole on the window's own "Show all". The height a window
// is assumed to have before it is measured comes from the same numbers (estimate.ts). Pure.

import type { MessageKey } from '$lib/i18n/index.svelte';
import type { Value } from '$lib/ipc/client';
import { readExcerpt, readFacts, type ExcerptLine } from './cards';
import { todosOf, type Todo } from './events';
import { isWebSearch, mcpServerName, outputText, webLinks, type WebLink } from './tools';
import type { WindowStep } from './turns';

/** Lines a window shows before its "Show all". */
export const PREVIEW_LINES = 10;
/** Of a terminal's output, the lines shown before "Show all". */
export const TERMINAL_LINES = 12;
/** Of the content a shown-whole window holds, at most this many lines are drawn. */
export const MAX_LINES = 2000;

/** The kinds of window: each its own look inside the same frame. */
export type WindowKind =
  | 'read'
  | 'edit'
  | 'write'
  | 'terminal'
  | 'search'
  | 'files'
  | 'web'
  | 'plan'
  | 'agent'
  | 'mcp'
  | 'tool'
  | 'denied';

/** The name in a window's title bar, by its kind. */
export const WINDOW_NAME: Readonly<Record<WindowKind, MessageKey>> = {
  read: 'work.window.read',
  edit: 'work.window.edit',
  write: 'work.window.write',
  terminal: 'work.window.terminal',
  search: 'work.window.search',
  files: 'work.window.files',
  web: 'work.window.web',
  plan: 'work.window.plan',
  agent: 'work.window.agent',
  mcp: 'work.window.mcp',
  tool: 'work.window.tool',
  denied: 'work.window.tool',
};

const obj = (v: Value | undefined): Record<string, Value> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null;
const str = (v: Value | undefined): string | null => (typeof v === 'string' && v !== '' ? v : null);

export function windowKind(step: WindowStep): WindowKind {
  switch (step.kind) {
    case 'denial':
      return 'denied';
    case 'page':
      return 'web';
    case 'agent':
      return 'agent';
    case 'call': {
      const item = step.item;
      switch (item.toolKind) {
        case 'read':
        case 'edit':
        case 'write':
          return item.toolKind;
        case 'bash':
          return item.name === 'TaskStop' ? 'tool' : 'terminal';
        case 'search':
          return item.name === 'Glob' || item.name === 'LS' ? 'files' : 'search';
        case 'web':
          return 'web';
        case 'todo':
          return 'plan';
        case 'mcp':
          return 'mcp';
        default:
          return 'tool';
      }
    }
  }
}

/** A row of a search's window: a file, or a line of it that matched. */
export type HitRow =
  { kind: 'file'; path: string; count: number } | { kind: 'hit'; line: number; text: string };

/** What is inside a window, in the order it is drawn; `cut` lines wait for "Show all". */
export type WindowBody =
  | { kind: 'none' }
  /** A Read's lines, with the file's numbers. */
  | { kind: 'code'; lines: readonly ExcerptLine[]; cut: number }
  /** An edit's change: DiffBlock's rows, drawn by the window. */
  | { kind: 'diff' }
  | { kind: 'terminal'; command: string; output: readonly string[]; cut: number }
  | { kind: 'hits'; rows: readonly HitRow[]; cut: number }
  | { kind: 'links'; links: readonly WebLink[]; cut: number }
  | { kind: 'page'; url: string | null; lines: readonly string[]; cut: number }
  | { kind: 'todo'; todos: readonly Todo[] }
  | { kind: 'agent' }
  /** A call's arguments (a server's) and what it returned. */
  | { kind: 'text'; args: readonly (readonly [string, string])[]; lines: readonly string[]; cut: number };

const linesOf = (text: string): string[] => {
  const out = outputText(text);
  return out === '' ? [] : out.split('\n');
};

/** `rows` cut at `max` unless shown whole: the rows drawn, and how many wait. */
function cutAt<T>(rows: readonly T[], max: number, open: boolean): { shown: T[]; cut: number } {
  const limit = open ? MAX_LINES : max;
  return { shown: rows.slice(0, limit), cut: Math.max(0, rows.length - limit) };
}

/** A grep's output as files and their hits; a glob's as files. */
export function hitRows(text: string): HitRow[] {
  const lines = linesOf(text).filter((l) => l.trim() !== '');
  if (lines.length === 0 || /^(no files found|no matches found)/iu.test(lines[0] ?? '')) return [];
  const rows: HitRow[] = [];
  let file = null as Extract<HitRow, { kind: 'file' }> | null;
  for (const line of lines) {
    const m = /^(.+?)[:-](\d+)[:-](.*)$/u.exec(line);
    if (!m) {
      file = null;
      rows.push({ kind: 'file', path: line.trim(), count: 0 });
      continue;
    }
    const path = m[1] as string;
    if (file?.path !== path) {
      file = { kind: 'file', path, count: 0 };
      rows.push(file);
    }
    file.count += 1;
    rows.push({ kind: 'hit', line: Number(m[2]), text: m[3] ?? '' });
  }
  return rows;
}

/** The arguments of a server's call, as key and value, at most a few. */
function argsOf(input: Value): (readonly [string, string])[] {
  const f = obj(input);
  if (!f) return [];
  return Object.entries(f)
    .slice(0, 4)
    .map(([k, v]) => {
      let text = typeof v === 'string' ? v : JSON.stringify(v);
      text = (text ?? '').replace(/\s+/gu, ' ');
      return [k, text.length > 160 ? `${text.slice(0, 159)}…` : text] as const;
    });
}

/** What a window holds; `open`: it is shown whole. */
export function windowBody(step: WindowStep, open: boolean): WindowBody {
  const kind = windowKind(step);
  if (step.kind === 'denial') return { kind: 'none' };
  if (step.kind === 'agent') return { kind: 'agent' };
  if (step.kind === 'page') {
    const text = step.item.result?.text ?? '';
    const { shown, cut } = cutAt(linesOf(text), 4, open);
    return { kind: 'page', url: str(obj(step.item.input)?.url), lines: shown, cut };
  }
  const item = step.item;
  const result = item.result?.text ?? '';
  const failed = item.phase === 'failed' ? (item.error ?? '') : '';
  switch (kind) {
    case 'read': {
      const facts = readFacts(item.result?.structured);
      const lines = facts?.type === 'text' && !item.error && item.result ? readExcerpt(item.result.text) : [];
      if (lines.length === 0) break;
      const { shown, cut } = cutAt(lines, PREVIEW_LINES, open);
      return { kind: 'code', lines: shown, cut };
    }
    case 'edit':
    case 'write':
      if (item.provisional || item.denial) break;
      return { kind: 'diff' };
    case 'terminal': {
      const command = str(obj(item.input)?.command) ?? '';
      const output = item.phase === 'running' || item.denial ? [] : linesOf(result || failed);
      const { shown, cut } = cutAt(output, TERMINAL_LINES, open);
      return { kind: 'terminal', command, output: shown, cut };
    }
    case 'search':
    case 'files': {
      const rows = item.phase === 'done' ? hitRows(result) : [];
      if (rows.length === 0) break;
      const { shown, cut } = cutAt(rows, PREVIEW_LINES, open);
      return { kind: 'hits', rows: shown, cut };
    }
    case 'web': {
      if (item.phase !== 'done') break;
      if (isWebSearch(item.name)) {
        const { shown, cut } = cutAt(webLinks(result), 5, open);
        return shown.length > 0 ? { kind: 'links', links: shown, cut } : { kind: 'none' };
      }
      const { shown, cut } = cutAt(linesOf(result), 4, open);
      return { kind: 'page', url: str(obj(item.input)?.url), lines: shown, cut };
    }
    case 'plan': {
      const todos = todosOf(obj(item.input)?.todos);
      return todos.length > 0 ? { kind: 'todo', todos } : { kind: 'none' };
    }
    default: {
      if (item.toolKind === 'checklist') break;
      const args = kind === 'mcp' ? argsOf(item.input) : [];
      const out = item.phase === 'running' || item.denial ? [] : linesOf(result || failed);
      const { shown, cut } = cutAt(out, kind === 'mcp' ? 6 : 4, open);
      if (args.length === 0 && shown.length === 0) break;
      return { kind: 'text', args, lines: shown, cut };
    }
  }
  // A failed call's error is what it returned.
  if (failed && step.kind === 'call' && !item.denial) {
    const { shown, cut } = cutAt(linesOf(failed), 4, open);
    return { kind: 'text', args: [], lines: shown, cut };
  }
  return { kind: 'none' };
}

/** The name a server's window has: the server's own. */
export const serverName = (name: string, server: string | null): string =>
  mcpServerName(name, server) || name;

/** A read's lines out of the file's: "84–95 of 212", and where they stand in it (0..1). */
export function readRange(
  structured: Parameters<typeof readFacts>[0],
): { from: number; to: number; total: number | null } | null {
  const facts = readFacts(structured);
  if (facts?.type !== 'text' || facts.start === null || !facts.lines) return null;
  return { from: facts.start, to: facts.start + facts.lines - 1, total: facts.total };
}

/** How many lines of content a window body draws: for its height before it is measured. */
export function bodyLines(body: WindowBody): number {
  switch (body.kind) {
    case 'none':
    case 'agent':
      return body.kind === 'agent' ? 3 : 0;
    case 'diff':
      return 8;
    case 'code':
      return body.lines.length + (body.cut > 0 ? 1.4 : 0);
    case 'terminal':
      return 1 + body.output.length + (body.cut > 0 ? 1.4 : 0);
    case 'hits':
      return body.rows.length * 1.2 + (body.cut > 0 ? 1.4 : 0);
    case 'links':
      return body.links.length * 1.3;
    case 'page':
      return 1.5 + body.lines.length;
    case 'todo':
      return body.todos.length * 1.4;
    case 'text':
      return body.args.length + body.lines.length + (body.cut > 0 ? 1.4 : 0);
  }
}
