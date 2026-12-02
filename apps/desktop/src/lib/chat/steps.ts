// The steps of a turn's work: each call, page, agent or denied call stands on the work's line as a
// row of its own (components/chat/rows/CallStep.svelte), in the chat and on an agent's page in the
// Agents panel (agents/feed.ts). What each says is here: its word, what it acted on, what came of
// it in a word, its mark, its time and the file it names.

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { CardEntry } from '$lib/stores/cards.svelte';
import { patchOf, readFacts } from './cards';
import type { ChatItem, DenialItem, SubagentItem, ThinkingItem, ToolItem } from './timeline.svelte';
import { editCounts, editPath } from './edits';
import { fetchTarget, relativePath, toolView, verbKey, type ToolView } from './tools';

export type T = (key: MessageKey, params?: Params) => string;

export type WorkItem = ThinkingItem | ToolItem | SubagentItem | DenialItem;

export type Step =
  | { kind: 'call'; key: string; item: ToolItem }
  /** A page: the agent that fetched it. */
  | { kind: 'page'; key: string; item: SubagentItem }
  | { kind: 'agent'; key: string; item: SubagentItem }
  /** A call that was denied before it had an item of its own. */
  | { kind: 'denial'; key: string; item: DenialItem };

/** An agent that fetches a page for the model is a page, not an agent. */
export function isPage(item: SubagentItem): boolean {
  return item.agentType === 'web-fetch';
}

/** Cards stand for these calls; their answers are records. */
export function isAsked(item: ToolItem): boolean {
  return item.toolKind === 'plan' || item.toolKind === 'question';
}

/** A step that tells nothing about the work: it stands between texts of one answer. */
export function isQuiet(item: WorkItem): boolean {
  return item.kind === 'tool' && (item.toolKind === 'todo' || item.toolKind === 'checklist');
}

/** Thinking worth a place on the line: it can be read, it runs, it took its time, or the CLI counted it. */
export function isThought(item: ThinkingItem): boolean {
  return (
    item.readable ||
    item.streaming ||
    (item.endedAt ?? item.startedAt) - item.startedAt >= 1000 ||
    (item.estimate ?? 0) > 0
  );
}

/** The step a call, a page, an agent or a denial is; null for what is none (a call a card answers). */
export function stepOf(item: ChatItem): Step | null {
  switch (item.kind) {
    case 'tool':
      return isAsked(item) ? null : { kind: 'call', key: item.key, item };
    case 'subagent':
      return { kind: isPage(item) ? 'page' : 'agent', key: item.key, item };
    case 'denial':
      return { kind: 'denial', key: item.key, item };
    default:
      return null;
  }
}

/** When a call began to run: when its card was answered, if it waited for one. */
function ranFrom(item: ToolItem): number {
  return item.ranFrom ?? item.startedAt;
}

/** The view of a call, as the verbs read it. */
export function callView(item: ToolItem, cwd: string | null): ToolView {
  return toolView(
    {
      name: item.name,
      kind: item.toolKind,
      input: item.input,
      phase: item.phase,
      result: item.result,
      mcpServer: item.mcpServer,
    },
    cwd,
  );
}

export interface StepWords {
  word: string;
  /** What it acted on, or ''. */
  target: string;
  /** All of it, for the tooltip. */
  title: string;
}

/** The subject of the chat's task of an id, for a step that names a task ("Completed Fix the resize"). */
export type TaskSubject = (id: string) => string | null;

export function stepWords(step: Step, t: T, cwd: string | null, tasks?: TaskSubject): StepWords {
  const say = (word: MessageKey, target = '', title = target): StepWords => ({
    word: t(word),
    target,
    title,
  });
  switch (step.kind) {
    case 'page': {
      const page = fetchTarget(step.item.input);
      return say(
        verbKey('fetch', step.item.phase === 'running'),
        page?.host ?? step.item.description,
        page?.url ?? step.item.description,
      );
    }
    case 'agent':
      return say('work.agent', step.item.description || step.item.agentType);
    case 'denial':
      return say(verbKey('use', false), step.item.toolName);
    case 'call': {
      const item = step.item;
      const view = callView(item, cwd);
      // Its input still streams: what it will act on is not known.
      if (item.provisional) return say(view.verb, '', view.title);
      // A file by its path in the chat's folder.
      const file = ['read', 'edit', 'write'].includes(item.toolKind) ? editPath(item) : null;
      if (file) return say(view.verb, relativePath(file, cwd), file);
      // A task by its subject where the chat knows it, else by its id.
      const subject = view.task === undefined ? null : (tasks?.(view.task) ?? null);
      return subject ? say(view.verb, subject) : say(view.verb, view.target, view.title);
    }
  }
}

/** The lines an edit added and removed. */
export function stepCounts(step: Step): { added: number; removed: number } | null {
  if (step.kind !== 'call' || (step.item.toolKind !== 'edit' && step.item.toolKind !== 'write')) return null;
  const counts = editCounts(step.item);
  return counts.added + counts.removed > 0 ? counts : null;
}

/** "212 lines", "Lines 84–95 of 212": the lines a read showed. */
function readLines(item: ToolItem, t: T): string | null {
  const facts = readFacts(item.result?.structured);
  if (facts?.type !== 'text' || !facts.lines) return null;
  const start = facts.start ?? 1;
  if (start <= 1 && (facts.total === null || facts.lines >= facts.total))
    return t(facts.lines === 1 ? 'work.lines.one' : 'work.lines', { count: facts.lines });
  const to = start + facts.lines - 1;
  return facts.total === null
    ? t('work.readLines', { from: start, to })
    : t('work.readLinesOf', { from: start, to, total: facts.total });
}

/** The exit code a failed command names. */
export function exitCode(item: ToolItem): number | null {
  const m = item.toolKind === 'bash' ? /^Exit code (\d+)/u.exec(item.error ?? '') : null;
  const code = m ? Number(m[1]) : 0;
  return code === 0 ? null : code;
}

/**
 * How long a finished call took, ms; null where it is not known or it still runs. Its time is its
 * own: the wait for the user's answer is not in it.
 */
export function stepTook(step: Step): number | null {
  if (step.kind !== 'call' || step.item.denial || step.item.phase === 'running') return null;
  const { durationMs, startedAt } = step.item;
  return durationMs === null ? null : Math.max(0, startedAt + durationMs - ranFrom(step.item));
}

/**
 * When a step that runs began (its clock counts from there); null for one that ended, and for a call
 * that does not run yet: its input is still written, or it waits for the user's answer. A call that
 * waited counts from the answer.
 */
export function stepSince(step: Step): number | null {
  switch (step.kind) {
    case 'denial':
      return null;
    case 'call': {
      const item = step.item;
      return item.phase === 'running' && !item.provisional && !item.waiting ? ranFrom(item) : null;
    }
    default:
      return step.item.phase === 'running' ? step.item.startedAt : null;
  }
}

/** What came of it, in a word: the lines a read showed, files, results. */
export function stepFacts(step: Step, t: T, cwd: string | null): string[] {
  if (step.kind !== 'call' || step.item.denial) return [];
  const item = step.item;
  if (item.toolKind === 'read') {
    const lines = readLines(item, t);
    return lines ? [lines] : [];
  }
  const note = callView(item, cwd).note;
  return note ? [t(note.key, { count: note.count ?? 0, name: note.name ?? '', done: note.done ?? 0 })] : [];
}

export type StepMark = 'working' | 'waits' | 'failed' | 'denied' | 'stopped' | null;

/** Its card was answered: how (a denial is its mark). */
export function stepAnswer(entry: CardEntry | undefined): 'allowOnce' | 'always' | 'deny' | null {
  if (!entry || entry.status !== 'answered' || entry.request.kind.type !== 'permission') return null;
  if (entry.record?.kind === 'permission')
    return entry.record.outcome === 'deny'
      ? 'deny'
      : entry.record.outcome === 'allowOnce'
        ? 'allowOnce'
        : 'always';
  const kind = entry.request.options.find((o) => o.id === entry.answeredWith)?.kind;
  if (kind === 'deny') return 'deny';
  return kind === 'allowAlways' || kind === 'allowSession'
    ? 'always'
    : kind === 'allowOnce'
      ? 'allowOnce'
      : null;
}

export function stepMark(step: Step, entry?: CardEntry): StepMark {
  switch (step.kind) {
    case 'denial':
      return 'denied';
    case 'page':
    case 'agent':
      if (step.item.phase === 'running') return 'working';
      if (step.item.taskStatus === 'stopped') return 'stopped';
      return step.item.phase === 'failed' ? 'failed' : null;
    case 'call': {
      const item = step.item;
      if (item.denial || stepAnswer(entry) === 'deny') return 'denied';
      if (item.provisional) return item.phase === 'running' ? 'working' : 'stopped';
      if (item.phase === 'running')
        return item.waiting || entry?.status === 'open' || entry?.status === 'sending' ? 'waits' : 'working';
      return item.phase === 'failed' ? 'failed' : null;
    }
  }
}

/** The file a step names, and the line it opens at; null for what is no file. */
export function stepFile(step: Step): { path: string; line: number | null; find: string | null } | null {
  if (step.kind !== 'call') return null;
  const item = step.item;
  if (!['read', 'edit', 'write'].includes(item.toolKind) || item.provisional) return null;
  const path = editPath(item);
  if (path === null) return null;
  const structured = item.result?.structured;
  if (item.toolKind === 'read') {
    const start = readFacts(structured)?.start ?? inputNumber(item, 'offset');
    return { path, line: start !== null && start > 1 ? start : null, find: null };
  }
  const hunks = patchOf(structured);
  const line = hunks ? firstAdded(hunks) : null;
  return { path, line, find: line === null ? newText(item) : null };
}

const inputOf = (item: ToolItem) =>
  item.input !== null && typeof item.input === 'object' && !Array.isArray(item.input) ? item.input : {};

function inputNumber(item: ToolItem, field: string): number | null {
  const v = inputOf(item)[field];
  return typeof v === 'number' ? v : null;
}

function firstAdded(hunks: NonNullable<ReturnType<typeof patchOf>>): number | null {
  for (const h of hunks) {
    let n = h.newStart;
    for (const line of h.lines) {
      if (line.startsWith('+')) return n;
      if (!line.startsWith('-') && !line.startsWith('\\')) n++;
    }
  }
  return hunks[0] ? Math.max(1, hunks[0].newStart) : null;
}

/** The first line an edit's new text has and its old one had not. */
function newText(item: ToolItem): string | null {
  const input = inputOf(item);
  const edits = Array.isArray(input.edits)
    ? (input.edits[0] as Record<string, unknown> | undefined)
    : undefined;
  const text = input.new_string ?? edits?.new_string;
  const before = input.old_string ?? edits?.old_string;
  if (typeof text !== 'string') return null;
  const old = new Set(typeof before === 'string' ? before.split('\n') : []);
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  return lines.find((l) => !old.has(l)) ?? lines[0] ?? null;
}
