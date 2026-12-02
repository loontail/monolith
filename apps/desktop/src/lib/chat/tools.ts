// How a tool call reads: one table of verbs for the transcript's steps, a turn's line of work and
// the Agents panel, what each call acted on ("Read lib.rs", "Ran cargo test", "Looked for
// **/*.rs", "Planned Fix the resize", "Completed #2", "Loaded tools TaskCreate, TaskUpdate") and
// what its result says in a word ("in 3 files", "2 of 4 done"). Everything is text.

import { diffCounts, editDiffs, type DiffCounts, type EditDiff } from '$lib/cards/diff';
import { skillChip } from '$lib/extensions/chips';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type { Value } from '$lib/ipc/client';
import { safeHref } from '$lib/markdown';
import { todosOf, type Denial, type ToolKind, type ToolResult } from './events';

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

/** "Denied by Auto mode", "Denied by a rule", … (a denial without a card). */
export function denialLabel(denial: Pick<Denial, 'by'>): MessageKey {
  return `work.denied.${denial.by}`;
}

export interface ToolView {
  /** The verb, in the tense of the phase. */
  verb: MessageKey;
  /** What it acted on (a file's name, a command, a pattern, a host), or ''. */
  target: string;
  /** The full target for the tooltip (an absolute path, a multi-line command). */
  title: string;
  /** What its result says ("in 12 files", "2 of 4 done"). */
  note: { key: MessageKey; count?: number; name?: string; done?: number } | null;
  /**
   * The id of the chat's task it is about (TaskUpdate, TaskGet): its target is "#2" until the chat
   * names that task by its subject.
   */
  task?: string;
}

const firstLine = (text: string, max = 200): string => {
  const line = text.split(/\r?\n/u).find((l) => l.trim() !== '') ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** A value as one short line (a string as it is, anything else as JSON). */
function oneLine(v: Value | undefined, max = 120): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return firstLine(v, max);
  try {
    return firstLine(JSON.stringify(v), max);
  } catch {
    return '';
  }
}

const num = (v: Value | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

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

/** The verbs, each in two tenses: `tool.<verb>.running` and `tool.<verb>.done`. */
export type Verb =
  | 'read'
  | 'edit'
  | 'write'
  | 'bash'
  | 'grep'
  | 'glob'
  | 'list'
  | 'fetch'
  | 'webSearch'
  | 'use'
  | 'workflow'
  | 'schedule'
  | 'plan'
  | 'agent'
  | 'think'
  | 'message'
  | 'loopEnd'
  | 'cronDelete'
  | 'cronList'
  | 'remote'
  | 'worktreeEnter'
  | 'worktreeExit'
  | 'agents'
  | 'notify'
  | 'findings'
  | 'taskStop'
  | 'loadTool'
  | 'loadTools'
  | 'findTools'
  | 'taskDone'
  | 'taskStart'
  | 'taskReopen'
  | 'taskDelete'
  | 'taskUpdate'
  | 'taskGet'
  | 'taskList';

export function verbKey(verb: Verb, running: boolean): MessageKey {
  return `tool.${verb}.${running ? 'running' : 'done'}`;
}

/** The host of an address, or the address as given. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** The first http(s) address in a text (a `web-fetch` agent's prompt), or null. */
export function firstUrl(text: string): string | null {
  const m = /https?:\/\/[^\s"'<>)\]]+/iu.exec(text);
  return m ? safeHref(m[0].replace(/[.,;:!?]+$/u, '')) : null;
}

/** What a `web-fetch` subagent fetches: from its prompt or description. */
export function fetchTarget(input: Value): { host: string; url: string } | null {
  const f = obj(input);
  for (const field of [f?.prompt, f?.description]) {
    const url = typeof field === 'string' ? firstUrl(field) : null;
    if (url) return { host: hostOf(url), url };
  }
  return null;
}

export interface WebLink {
  title: string;
  url: string;
}

/**
 * The result links of a WebSearch: the CLI's text carries them as
 * `Links: [{"title": …, "url": …}, …]`. Only http(s) addresses, at most 20.
 */
export function webLinks(text: string): WebLink[] {
  const at = text.indexOf('Links: [');
  if (at < 0) return [];
  const start = at + 'Links: '.length;
  // The array ends at the bracket that closes it (titles may hold brackets in strings).
  let depth = 0;
  let inString = false;
  let end = -1;
  for (let i = start; i < text.length && i < start + 200_000; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) {
      end = i + 1;
      break;
    }
  }
  if (end < 0) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: WebLink[] = [];
  for (const raw of parsed) {
    const l =
      raw !== null && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : null;
    const url = typeof l?.url === 'string' ? safeHref(l.url) : null;
    if (!url) continue;
    const title =
      typeof l?.title === 'string' && l.title.trim() !== '' ? firstLine(l.title, 160) : hostOf(url);
    out.push({ title, url });
    if (out.length >= 20) break;
  }
  return out;
}

/** The name a Workflow call runs: `name`, else the script's `meta` name, else its file. */
function workflowName(f: Obj, structured: Obj | null): string {
  const reported = str(structured?.workflowName);
  if (reported) return reported;
  const name = str(f.name);
  if (name) return name;
  const script = str(f.script);
  const meta = script ? /meta\s*=\s*\{[^}]*?name\s*:\s*['"`]([^'"`]{1,80})['"`]/u.exec(script) : null;
  if (meta?.[1]) return meta[1];
  const path = str(f.scriptPath);
  return path ? baseName(path) : '';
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

export function toolView(tool: ToolLike, cwd: string | null): ToolView {
  const f = obj(tool.input) ?? {};
  const path = str(f.file_path) ?? str(f.notebook_path) ?? str(f.path);
  const structured = obj(tool.result?.structured as Value | undefined);
  const done = tool.phase === 'done' && tool.result ? tool.result : null;
  const view = (verb: Verb, target: string, title = target, note: ToolView['note'] = null): ToolView => ({
    verb: verbKey(verb, tool.phase === 'running'),
    target,
    title,
    note,
  });
  const counted = (key: 'inFiles' | 'found' | 'results' | 'findings' | 'items', count: number) => ({
    key: `tool.note.${key}${count === 1 ? '.one' : ''}` as MessageKey,
    count,
  });
  switch (tool.kind) {
    case 'read':
    case 'edit':
    case 'write':
      return view(tool.kind, path ? baseName(path) : tool.name, path ?? tool.name);
    case 'bash': {
      if (tool.name === 'TaskStop') return view('taskStop', str(f.task_id) ?? str(f.shell_id) ?? '');
      const command = str(f.command) ?? '';
      return view('bash', firstLine(command) || tool.name, command || tool.name);
    }
    case 'search': {
      const files = done ? resultFileCount(done.text) : null;
      if (tool.name === 'LS')
        return view(
          'list',
          path ? relativePath(path, cwd) : '',
          path ?? '',
          files === null ? null : counted('found', files),
        );
      if (tool.name === 'Glob')
        return view(
          'glob',
          str(f.pattern) ?? '',
          str(f.pattern) ?? '',
          files === null ? null : counted('found', files),
        );
      // Not a search of files: the CLI loads the tools it names, or those its words find. Done, its
      // result names what it loaded; until then (and in a chat kept before it did) a selection
      // names them itself, a search by words says its words.
      if (tool.name === 'ToolSearch') {
        const query = str(f.query) ?? '';
        const names = query.startsWith('select:') ? query.slice('select:'.length).split(',') : null;
        const matches = Array.isArray(structured?.matches)
          ? structured.matches.flatMap((m) => str(m) ?? [])
          : null;
        const loaded = matches ?? (names ?? []).map((n) => n.trim()).filter(Boolean);
        if (loaded.length === 0)
          return view('findTools', query, query, matches ? { key: 'tool.note.noTools' } : null);
        return view(loaded.length === 1 ? 'loadTool' : 'loadTools', loaded.join(', '));
      }
      const pattern = str(f.pattern) ?? str(f.query) ?? path ?? tool.name;
      return view('grep', pattern, pattern, files === null ? null : counted('inFiles', files));
    }
    case 'web': {
      if (isWebSearch(tool.name)) {
        const count = done ? (num(structured?.results) ?? webLinks(done.text).length) : null;
        const query = str(f.query) ?? '';
        return view('webSearch', query, query, count === null ? null : counted('results', count));
      }
      const url = str(f.url) ?? '';
      return view('fetch', hostOf(url), url);
    }
    case 'workflow':
      return view('workflow', workflowName(f, structured));
    case 'skill': {
      const full = (str(f.skill) ?? str(f.name) ?? '').replace(/^\//u, '');
      // "Used triage (plugin issue-kit)": a plugin's or the account's skill by its own name.
      const chip = full ? skillChip(full) : null;
      const args = oneLine(f.args);
      return view(
        'use',
        chip?.name ?? tool.name,
        [full || tool.name, args].filter(Boolean).join(' '),
        chip?.from ?? null,
      );
    }
    case 'message': {
      const to = str(f.to) ?? str(f.recipient) ?? str(f.project) ?? str(f.session) ?? '';
      const says = oneLine(f.summary ?? f.message ?? f.content);
      return view('message', to, [to, says].filter(Boolean).join(': '));
    }
    case 'schedule':
      switch (tool.name) {
        case 'ScheduleWakeup':
          if (f.stop === true) return view('loopEnd', oneLine(f.reason));
          return view('schedule', oneLine(f.prompt) || oneLine(f.reason));
        case 'CronCreate':
          return view(
            'schedule',
            oneLine(f.prompt),
            [oneLine(f.prompt), str(structured?.humanSchedule) ?? str(f.cron)].filter(Boolean).join(' '),
          );
        case 'CronDelete':
          return view('cronDelete', str(f.id) ?? '');
        case 'CronList': {
          const total = num(structured?.total);
          return view('cronList', '', '', total === null ? null : counted('items', total));
        }
        default:
          return view('remote', [str(f.action), str(f.trigger_id)].filter(Boolean).join(' '));
      }
    case 'worktree': {
      if (tool.name === 'ExitWorktree')
        return view(
          'worktreeExit',
          '',
          '',
          f.action === 'remove'
            ? { key: 'tool.note.worktreeRemoved' }
            : f.action === 'keep'
              ? { key: 'tool.note.worktreeKept' }
              : null,
        );
      const where = str(f.name) ?? (str(f.path) ? baseName(str(f.path) ?? '') : '');
      return view('worktreeEnter', where, str(f.path) ?? where);
    }
    case 'agents':
      return view('agents', '');
    case 'notify':
      return view('notify', oneLine(f.message ?? f.title, 160));
    case 'findings': {
      const count = Array.isArray(f.findings) ? f.findings.length : null;
      return view('findings', '', '', count === null ? null : counted('findings', count));
    }
    case 'checklist':
      return taskView(tool, f, structured, view, counted);
    case 'todo': {
      // What was planned, item by item, and how far it is.
      const todos = todosOf(f.todos);
      const items = todos.map((todo) => todo.content);
      const done = todos.filter((todo) => todo.status === 'completed').length;
      return view(
        'plan',
        items.join(', '),
        items.join('\n'),
        todos.length > 0 ? { key: 'work.planDone', count: todos.length, done } : null,
      );
    }
    case 'mcp':
      return view('use', mcpToolName(tool.name), tool.name);
    default:
      return view('use', tool.name);
  }
}

/** The id of the task a TaskUpdate or a TaskGet is about, under any of the names the CLI repairs. */
export function taskIdOf(input: Value): string | null {
  const f = obj(input);
  return str(f?.taskId) ?? str(f?.task_id) ?? str(f?.id);
}

/**
 * The task a finished call names with its subject: a TaskCreate's (its id from its result, or its
 * text "Task #4 created"), a TaskUpdate's that renamed it; null for any other.
 */
export function namedTask(
  tool: Pick<ToolLike, 'name' | 'input' | 'result'>,
): { id: string; subject: string } | null {
  const f = obj(tool.input);
  if (tool.name === 'TaskUpdate') {
    const id = taskIdOf(tool.input);
    const subject = str(f?.subject);
    return id && subject ? { id, subject } : null;
  }
  if (tool.name !== 'TaskCreate' || !tool.result) return null;
  const made = obj(obj(tool.result.structured as Value | undefined)?.task);
  const id = str(made?.id) ?? /Task #(\S+) created/u.exec(tool.result.text)?.[1] ?? null;
  const subject = str(f?.subject) ?? str(made?.subject);
  return id && subject ? { id, subject } : null;
}

/** What a call of Claude's task tools did, and to which task. */
function taskView(
  tool: ToolLike,
  f: Obj,
  structured: Obj | null,
  view: (verb: Verb, target: string, title?: string, note?: ToolView['note']) => ToolView,
  counted: (key: 'items', count: number) => NonNullable<ToolView['note']>,
): ToolView {
  switch (tool.name) {
    case 'TaskCreate':
      return view('plan', str(f.subject) ?? str(obj(structured?.task)?.subject) ?? '');
    case 'TaskUpdate': {
      const id = taskIdOf(tool.input);
      const status = str(f.status) ?? str(obj(structured?.statusChange)?.to);
      const verb: Verb =
        status === 'completed'
          ? 'taskDone'
          : status === 'in_progress'
            ? 'taskStart'
            : status === 'pending'
              ? 'taskReopen'
              : status === 'deleted'
                ? 'taskDelete'
                : 'taskUpdate';
      const renamed = str(f.subject);
      const named = view(verb, renamed ?? (id ? `#${id}` : ''));
      return id && !renamed ? { ...named, task: id } : named;
    }
    case 'TaskGet': {
      const id = taskIdOf(tool.input);
      const named = view('taskGet', id ? `#${id}` : '');
      return id ? { ...named, task: id } : named;
    }
    case 'TaskList': {
      const total = num(structured?.total);
      return view('taskList', '', '', total === null ? null : counted('items', total));
    }
    default:
      return view('plan', '');
  }
}

/** A search of the web, under either of its names. */
export function isWebSearch(name: string): boolean {
  return name === 'WebSearch' || name === 'web_search';
}

/** A call's output as an opened step shows it, whole: its line ends as LF, no empty lines at its end. */
export function outputText(text: string): string {
  return text.replace(/\r\n?/gu, '\n').replace(/\n+$/u, '');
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
