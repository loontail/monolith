// What a step of the work shows when it opens in place (components/chat/rows/StepBody.svelte), by
// its kind: the lines a Read showed, an edit's change, a command's output, a search's hits, a page or
// a web search's links, a checklist, an agent, a server's call with its arguments. Long content is
// cut at a few lines (a command's output keeps its last ones, where a run says how it ended) and
// shown whole on its own button. The height a body is assumed to have before it is measured comes
// from the same numbers (estimate.ts). Pure.

import type { Value } from '$lib/ipc/client';
import { readExcerpt, readFacts, resourceLinks, type ExcerptLine } from './cards';
import { todosOf, type Todo } from './events';
import { exitCode, type Step } from './steps';
import { isWebSearch, outputText, webLinks, type WebLink } from './tools';

/** Lines a body shows before its "Show all". */
export const PREVIEW_LINES = 10;
/** Of a command's output, the last lines shown before the earlier ones. */
export const TERMINAL_LINES = 12;
/** Of the content a body shown whole holds, at most this many lines are drawn. */
export const MAX_LINES = 2000;
/** A command longer than this, or of several lines, is said whole in its body: its row cuts it. */
export const COMMAND_CHARS = 80;

/** The kinds of body: each its own look inside the same frame. */
export type BodyKind =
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

const obj = (v: Value | undefined): Record<string, Value> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null;
const str = (v: Value | undefined): string | null => (typeof v === 'string' && v !== '' ? v : null);

export function bodyKind(step: Step): BodyKind {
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
          // ToolSearch loads tools: what it returned is no list of files.
          if (item.name === 'ToolSearch') return 'tool';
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

/** A row of a search's body: a file, or a line of it that matched. */
export type HitRow =
  { kind: 'file'; path: string; count: number } | { kind: 'hit'; line: number; text: string };

/** What is inside a body, in the order it is drawn; `cut` lines wait for "Show all". */
export type Body =
  | { kind: 'none' }
  /** A Read's lines, with the file's numbers. */
  | { kind: 'code'; lines: readonly ExcerptLine[]; cut: number }
  /** An edit's change: DiffBlock's rows, drawn by the body. */
  | { kind: 'diff' }
  /**
   * A command's output, its last lines; `cut` earlier ones wait. `command`: the command whole, where
   * its row cuts it (several lines, or long); null where the row says it. `exit`: the code a failed
   * command ended with, said under its output (its row says no code).
   */
  | {
      kind: 'terminal';
      command: string | null;
      output: readonly string[];
      cut: number;
      exit: number | null;
    }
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
function cutAt<T>(rows: readonly T[], max: number, whole: boolean): { shown: T[]; cut: number } {
  const limit = whole ? MAX_LINES : max;
  return { shown: rows.slice(0, limit), cut: Math.max(0, rows.length - limit) };
}

/** The last `max` of `rows` unless shown whole: the rows drawn, and how many before them wait. */
function lastOf<T>(rows: readonly T[], max: number, whole: boolean): { shown: T[]; cut: number } {
  const limit = whole ? MAX_LINES : max;
  const from = Math.max(0, rows.length - limit);
  return { shown: rows.slice(from), cut: from };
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

/** What a step holds when opened; `whole`: it is shown whole. */
export function bodyOf(step: Step, whole: boolean): Body {
  const kind = bodyKind(step);
  if (step.kind === 'denial') return { kind: 'none' };
  if (step.kind === 'agent') return { kind: 'agent' };
  if (step.kind === 'page') {
    const text = step.item.result?.text ?? '';
    const { shown, cut } = cutAt(linesOf(text), 4, whole);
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
      const { shown, cut } = cutAt(lines, PREVIEW_LINES, whole);
      return { kind: 'code', lines: shown, cut };
    }
    case 'edit':
    case 'write':
      if (item.provisional || item.denial) break;
      return { kind: 'diff' };
    case 'terminal': {
      const given = str(obj(item.input)?.command) ?? '';
      const command = given.includes('\n') || given.length > COMMAND_CHARS ? given : null;
      // The exit code a failure begins with is said under the output, where it is never cut away.
      const said = result || failed.replace(/^Exit code \d+\r?\n?/u, '');
      const output = item.phase === 'running' || item.denial ? [] : linesOf(said);
      const exit = item.denial ? null : exitCode(item);
      if (command === null && output.length === 0 && exit === null) break;
      const { shown, cut } = lastOf(output, TERMINAL_LINES, whole);
      return { kind: 'terminal', command, output: shown, cut, exit };
    }
    case 'search':
    case 'files': {
      const rows = item.phase === 'done' ? hitRows(result) : [];
      if (rows.length === 0) break;
      const { shown, cut } = cutAt(rows, PREVIEW_LINES, whole);
      return { kind: 'hits', rows: shown, cut };
    }
    case 'web': {
      if (item.phase !== 'done') break;
      if (isWebSearch(item.name)) {
        const { shown, cut } = cutAt(webLinks(result), 5, whole);
        return shown.length > 0 ? { kind: 'links', links: shown, cut } : { kind: 'none' };
      }
      const { shown, cut } = cutAt(linesOf(result), 4, whole);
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
      const { shown, cut } = cutAt(out, kind === 'mcp' ? 6 : 4, whole);
      if (args.length === 0 && shown.length === 0) break;
      return { kind: 'text', args, lines: shown, cut };
    }
  }
  // A failed call's error is what it returned.
  if (failed && step.kind === 'call' && !item.denial) {
    const { shown, cut } = cutAt(linesOf(failed), 4, whole);
    return { kind: 'text', args: [], lines: shown, cut };
  }
  return { kind: 'none' };
}

/** It has something to show when opened: its body, or what the call returned besides its text. */
export function hasBody(step: Step, body: Body): boolean {
  if (body.kind !== 'none') return true;
  if (step.kind !== 'call' || step.item.denial) return false;
  const result = step.item.result;
  if ((result?.images?.length ?? 0) > 0) return true;
  const read = step.item.toolKind === 'read' ? readFacts(result?.structured) : null;
  return read?.type === 'pdf' || read?.type === 'parts' || resourceLinks(result?.structured).length > 0;
}

/** A read's lines out of the file's: "84–95 of 212", and where they stand in it (0..1). */
export function readRange(
  structured: Parameters<typeof readFacts>[0],
): { from: number; to: number; total: number | null } | null {
  const facts = readFacts(structured);
  if (facts?.type !== 'text' || facts.start === null || !facts.lines) return null;
  return { from: facts.start, to: facts.start + facts.lines - 1, total: facts.total };
}
