// How a tool call reads in the chat (docs/design/chat-structured.md 5): a verb plus a
// target ("Read src/lib.rs", "Ran cargo test", "Edited session.rs +3 −1", "Used skill
// review", "Scheduled a wakeup in 10 min"), its result cut to a preview with "Show more",
// and which rows fold into one group. Everything is text.

import { diffCounts, editDiffs, type DiffCounts, type EditDiff } from '$lib/cards/diff';
import { skillChip } from '$lib/extensions/chips';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type { Value } from '$lib/ipc/client';
import { safeHref } from '$lib/markdown';
import type { Denial, ToolKind, ToolResult } from './events';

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

/**
 * What a tool row says about its call: its input still streams (`writing`, E3), a card asks
 * about it (`waiting`, E8), the CLI denied it without asking (`denied`), it stopped before
 * its input was complete (`stopped`), or its phase.
 */
export type ToolStatus = 'writing' | 'waiting' | 'denied' | 'stopped' | ToolPhase;

export function toolStatus(tool: {
  phase: ToolPhase;
  provisional: boolean;
  waiting: boolean;
  denial: Denial | null;
}): ToolStatus {
  if (tool.denial) return 'denied';
  if (tool.provisional) return tool.phase === 'running' ? 'writing' : 'stopped';
  if (tool.waiting && tool.phase === 'running') return 'waiting';
  return tool.phase;
}

/** "Denied by auto mode", "Denied by a rule", … (a denial without a card). */
export function denialLabel(denial: Pick<Denial, 'by'>): MessageKey {
  switch (denial.by) {
    case 'autoMode':
      return 'tool.denied.autoMode';
    case 'rule':
      return 'tool.denied.rule';
    case 'mode':
      return 'tool.denied.mode';
    case 'hook':
      return 'tool.denied.hook';
    default:
      return 'tool.denied.other';
  }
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
  /** The call's own words after that (a skill's arguments, a message's summary), or ''. */
  detail: string;
  /** Lines added and removed, for edits and writes. */
  counts: DiffCounts | null;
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
  workflow: ['tool.workflow.running', 'tool.workflow.done'],
  skill: ['tool.skill.running', 'tool.skill.done'],
  message: ['tool.message.running', 'tool.message.done'],
  wakeup: ['tool.wakeup.running', 'tool.wakeup.done'],
  loopEnd: ['tool.loopEnd.running', 'tool.loopEnd.done'],
  cron: ['tool.cron.running', 'tool.cron.done'],
  cronDelete: ['tool.cronDelete.running', 'tool.cronDelete.done'],
  cronList: ['tool.cronList.running', 'tool.cronList.done'],
  remote: ['tool.remote.running', 'tool.remote.done'],
  worktreeEnter: ['tool.worktreeEnter.running', 'tool.worktreeEnter.done'],
  worktreeExit: ['tool.worktreeExit.running', 'tool.worktreeExit.done'],
  agents: ['tool.agents.running', 'tool.agents.done'],
  notify: ['tool.notify.running', 'tool.notify.done'],
  findings: ['tool.findings.running', 'tool.findings.done'],
  taskCreate: ['tool.taskCreate.running', 'tool.taskCreate.done'],
  taskUpdate: ['tool.taskUpdate.running', 'tool.taskUpdate.done'],
  taskList: ['tool.taskList.running', 'tool.taskList.done'],
  taskGet: ['tool.taskGet.running', 'tool.taskGet.done'],
  taskStop: ['tool.taskStop.running', 'tool.taskStop.done'],
  other: ['tool.other.running', 'tool.other.done'],
};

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

/** What a `web-fetch` subagent fetches (orchestration G18): from its prompt or description. */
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
 * The result links of a WebSearch (cli-features D6): the CLI's text carries them as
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

function minutesNote(seconds: number): ToolView['note'] {
  return seconds < 90
    ? { key: 'tool.note.inSeconds', count: Math.round(seconds) }
    : { key: 'tool.note.inMinutes', count: Math.round(seconds / 60) };
}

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
  const structured = obj(tool.result?.structured as Value | undefined);
  const view = (
    key: keyof typeof VERBS,
    target: string,
    title = target,
    note: ToolView['note'] = null,
    detail = '',
  ): ToolView => ({
    verb: verbOf(key, tool.phase),
    target,
    title,
    note,
    detail,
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
      if (tool.name === 'TaskStop') {
        const task = str(f.task_id) ?? str(f.shell_id) ?? '';
        return view('taskStop', task, task);
      }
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
      if (tool.name === 'WebSearch' || tool.name === 'web_search') {
        const query = str(f.query) ?? '';
        const count =
          tool.phase === 'done'
            ? (num(structured?.results) ?? (tool.result ? webLinks(tool.result.text).length : null))
            : null;
        return view(
          'webSearch',
          query,
          query,
          count === null ? null : { key: count === 1 ? 'tool.note.results.one' : 'tool.note.results', count },
        );
      }
      const url = str(f.url) ?? '';
      return view('fetch', hostOf(url), url);
    }
    case 'workflow': {
      const name = workflowName(f, structured);
      const status = str(structured?.status) ?? '';
      const background = /launch|running|background|async/iu.test(status);
      const v = view(
        'workflow',
        name,
        name,
        background ? { key: 'tool.note.inBackground' } : null,
        oneLine(structured?.summary),
      );
      // Launched, not run: it works on in the background.
      return background && tool.phase === 'done' ? { ...v, verb: 'tool.workflow.started' } : v;
    }
    case 'skill': {
      const full = (str(f.skill) ?? str(f.name) ?? '').replace(/^\//u, '');
      if (!full) return view('skill', tool.name, tool.name, null, oneLine(f.args));
      // "Used skill triage (issue-kit)": a plugin's or the account's skill by its name
      // (W3-02c); the row adds a source a context breakdown reported for a plain name.
      const chip = skillChip(full);
      return view('skill', chip.name, full, chip.from, oneLine(f.args));
    }
    case 'message': {
      const to = str(f.to) ?? str(f.recipient) ?? str(f.project) ?? str(f.session) ?? '';
      return view('message', to, to, null, oneLine(f.summary ?? f.message ?? f.content));
    }
    case 'schedule':
      switch (tool.name) {
        case 'ScheduleWakeup': {
          if (f.stop === true) return view('loopEnd', '', '', null, oneLine(f.reason));
          const seconds = num(structured?.clampedDelaySeconds) ?? num(f.delaySeconds);
          return view('wakeup', '', '', seconds === null ? null : minutesNote(seconds), oneLine(f.reason));
        }
        case 'CronCreate': {
          const when = str(structured?.humanSchedule) ?? str(f.cron) ?? '';
          return view(
            'cron',
            when,
            str(f.cron) ?? when,
            f.recurring === false ? { key: 'tool.note.once' } : null,
            oneLine(f.prompt),
          );
        }
        case 'CronDelete':
          return view('cronDelete', str(f.id) ?? '', str(f.id) ?? '');
        case 'CronList': {
          const total = num(structured?.total);
          return view(
            'cronList',
            '',
            '',
            total === null
              ? null
              : { key: total === 1 ? 'tool.note.items.one' : 'tool.note.items', count: total },
          );
        }
        default: {
          const action = str(f.action) ?? '';
          const id = str(f.trigger_id);
          return view('remote', action, [action, id].filter(Boolean).join(' '), null, id ?? '');
        }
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
      return view('agents', '', '');
    case 'notify':
      return view('notify', '', '', null, oneLine(f.message ?? f.title, 160));
    case 'findings': {
      const count = Array.isArray(f.findings) ? f.findings.length : null;
      return view(
        'findings',
        '',
        '',
        count === null ? null : { key: count === 1 ? 'tool.note.findings.one' : 'tool.note.findings', count },
      );
    }
    case 'checklist': {
      const id = str(f.taskId) ?? (num(f.taskId) !== null ? String(f.taskId) : '');
      switch (tool.name) {
        case 'TaskCreate':
          return view('taskCreate', '', '', null, oneLine(f.subject, 160));
        case 'TaskUpdate': {
          const status = str(f.status);
          const known =
            status === 'pending' ||
            status === 'in_progress' ||
            status === 'completed' ||
            status === 'deleted';
          return view(
            'taskUpdate',
            id ? `#${id}` : '',
            id,
            known ? { key: `tool.note.task.${status}` as MessageKey } : null,
            oneLine(f.subject, 160),
          );
        }
        case 'TaskGet':
          return view('taskGet', id ? `#${id}` : '', id);
        default: {
          const total = num(structured?.total);
          return view(
            'taskList',
            '',
            '',
            total === null
              ? null
              : { key: total === 1 ? 'tool.note.items.one' : 'tool.note.items', count: total },
          );
        }
      }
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

/**
 * The group a call of this kind folds into with its neighbours of the same group (spec 5):
 * reads and searches ("Explored 3 files"), edits and writes ("Edited 3 files +10 −2",
 * ux-audit P1-7).
 */
export function groupKind(kind: ToolKind): 'explore' | 'edit' | null {
  if (kind === 'read' || kind === 'search') return 'explore';
  if (kind === 'edit' || kind === 'write') return 'edit';
  return null;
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
