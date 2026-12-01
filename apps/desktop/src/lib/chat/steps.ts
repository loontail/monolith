// The steps of a stretch of work: its calls and thinking in order,
// with reads and searches in a row, and edits in a row, as one step. What each says (its word, what
// it acted on, what came of it) is here; the rows draw it (components/chat/rows/StepRow.svelte). An
// agent's view in the Agents panel draws its own steps with the same rows (agents/feed.ts).

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { CardEntry } from '$lib/stores/cards.svelte';
import { patchOf, readFacts } from './cards';
import { formatTook } from './format';
import type { DenialItem, SubagentItem, ThinkingItem, ToolItem } from './timeline.svelte';
import { editCounts, editPath } from './edits';
import { fetchTarget, groupKind, toolView, verbKey, type ToolView } from './tools';

export type T = (key: MessageKey, params?: Params) => string;

export type WorkItem = ThinkingItem | ToolItem | SubagentItem | DenialItem;

export type Step =
  | { kind: 'thought'; key: string; item: ThinkingItem }
  | { kind: 'call'; key: string; item: ToolItem }
  /** A page: the agent that fetched it. */
  | { kind: 'page'; key: string; item: SubagentItem }
  | { kind: 'agent'; key: string; item: SubagentItem }
  /** A call that was denied before it had an item of its own. */
  | { kind: 'denial'; key: string; item: DenialItem }
  | { kind: 'group'; key: string; group: 'explore' | 'edit'; items: readonly ToolItem[] };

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

/** Thinking worth a message: it can be read, it runs, it took its time, or the CLI counted it. */
export function isThought(item: ThinkingItem): boolean {
  return (
    item.readable ||
    item.streaming ||
    (item.endedAt ?? item.startedAt) - item.startedAt >= 1000 ||
    (item.estimate ?? 0) > 0
  );
}

/** A call that stands alone says something its group would hide. */
function groupOf(item: WorkItem): 'explore' | 'edit' | null {
  if (item.kind !== 'tool' || item.provisional || item.waiting || item.denial) return null;
  return groupKind(item.toolKind);
}

export function stepsOf(items: readonly WorkItem[]): Step[] {
  const steps: Step[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i] as WorkItem;
    if (item.kind === 'thinking') {
      if (isThought(item)) steps.push({ kind: 'thought', key: item.key, item });
      continue;
    }
    if (item.kind === 'denial') {
      steps.push({ kind: 'denial', key: item.key, item });
      continue;
    }
    if (item.kind === 'subagent') {
      steps.push({ kind: isPage(item) ? 'page' : 'agent', key: item.key, item });
      continue;
    }
    const group = groupOf(item);
    const run = [item];
    while (group && i + 1 < items.length) {
      const next = items[i + 1] as WorkItem;
      // Thinking nobody can read does not part two reads.
      if (next.kind === 'thinking' && !isThought(next)) {
        i++;
        continue;
      }
      if (next.kind !== 'tool' || groupOf(next) !== group) break;
      run.push(next);
      i++;
    }
    steps.push(
      group && run.length > 1
        ? { kind: 'group', key: `group:${item.key}`, group, items: run }
        : { kind: 'call', key: item.key, item },
    );
  }
  return steps;
}

/** The keys of the items a step stands for. */
export function stepKeys(step: Step): string[] {
  return step.kind === 'group' ? step.items.map((i) => i.key) : [step.item.key];
}

/** When a call began to run: when its card was answered, if it waited for one. */
function ranFrom(item: ToolItem): number {
  return item.ranFrom ?? item.startedAt;
}

/** When it began (a call that waited for the user's answer: when it began to run). */
export function stepStart(step: Step): number | null {
  if (step.kind === 'group') {
    const first = step.items[0];
    return first ? ranFrom(first) : null;
  }
  if (step.kind === 'call') return ranFrom(step.item);
  return step.kind === 'denial' ? null : step.item.startedAt;
}

/** What opens under it: its details, its calls, or the Agents panel. */
export function stepOpens(step: Step): 'details' | 'calls' | 'agent' | null {
  switch (step.kind) {
    case 'thought':
      return step.item.readable ? 'details' : null;
    case 'group':
      return 'calls';
    case 'agent':
      return 'agent';
    case 'denial':
      return step.item.denial.reason || step.item.denial.message ? 'details' : null;
    case 'call':
      return step.item.provisional ? null : 'details';
    default:
      return 'details';
  }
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

export function stepWords(step: Step, t: T, cwd: string | null): StepWords {
  const say = (word: MessageKey, target = '', title = target): StepWords => ({
    word: t(word),
    target,
    title,
  });
  switch (step.kind) {
    case 'thought': {
      // "Thought for 6s": the time is the thought's whole fact, said with it.
      const took = formatTook(stepTook(step));
      return took && !step.item.streaming
        ? { word: t('work.thoughtFor', { time: took }), target: '', title: '' }
        : say(verbKey('think', step.item.streaming));
    }
    case 'page': {
      const page = fetchTarget(step.item.input);
      return say(
        verbKey('fetch', step.item.phase === 'running'),
        page?.host ?? step.item.description,
        page?.url ?? step.item.description,
      );
    }
    case 'agent':
      return say(verbKey('agent', false), step.item.description || step.item.agentType);
    case 'denial':
      return say(verbKey('use', false), step.item.toolName);
    case 'group': {
      const running = step.items.some((i) => i.phase === 'running');
      return say(verbKey(step.group, running), groupSays(step.group, step.items, t));
    }
    case 'call': {
      const view = callView(step.item, cwd);
      // Its input still streams: what it will act on is not known.
      return say(view.verb, step.item.provisional ? '' : view.target, view.title);
    }
  }
}

/** "4 files, 2 searches", "3 files". */
function groupSays(group: 'explore' | 'edit', items: readonly ToolItem[], t: T): string {
  const part = (n: number, one: MessageKey, many: MessageKey) =>
    n > 0 ? t(n === 1 ? one : many, { count: n }) : null;
  if (group === 'edit') {
    const files = new Set(items.map((i) => (editPath(i) ?? i.key).replace(/\\/gu, '/').toLowerCase()));
    return t(files.size === 1 ? 'tool.group.files.one' : 'tool.group.files', { count: files.size });
  }
  const reads = items.filter((i) => i.toolKind === 'read').length;
  return [
    part(reads, 'tool.group.files.one', 'tool.group.files'),
    part(items.length - reads, 'tool.group.searches.one', 'tool.group.searches'),
  ]
    .filter((p) => p !== null)
    .join(', ');
}

/** The lines an edit, or several, added and removed. */
export function stepCounts(step: Step): { added: number; removed: number } | null {
  const edits =
    step.kind === 'group' && step.group === 'edit'
      ? step.items
      : step.kind === 'call' && (step.item.toolKind === 'edit' || step.item.toolKind === 'write')
        ? [step.item]
        : [];
  const sum = { added: 0, removed: 0 };
  for (const edit of edits) {
    const counts = editCounts(edit);
    sum.added += counts.added;
    sum.removed += counts.removed;
  }
  return sum.added + sum.removed > 0 ? sum : null;
}

/** "12-40": the lines a read showed, when it was not all of them. */
function readLines(item: ToolItem): string | null {
  const facts = readFacts(item.result?.structured);
  if (facts?.type !== 'text' || facts.start === null || !facts.lines) return null;
  if (facts.start <= 1 && (facts.total === null || facts.lines >= facts.total)) return null;
  return `${facts.start}-${facts.start + facts.lines - 1}`;
}

/** The exit code a failed command names. */
export function exitCode(item: ToolItem): number | null {
  const m = item.toolKind === 'bash' ? /^Exit code (\d+)/u.exec(item.error ?? '') : null;
  const code = m ? Number(m[1]) : 0;
  return code === 0 ? null : code;
}

/**
 * How long a finished thought or call took, ms; null where it is not known or it still runs. A call's
 * time is its own: the wait for the user's answer is not in it.
 */
export function stepTook(step: Step): number | null {
  if (step.kind === 'thought') {
    const { startedAt, endedAt } = step.item;
    return endedAt === null ? null : Math.max(0, endedAt - startedAt);
  }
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
  const runs = (item: ToolItem) => item.phase === 'running' && !item.provisional && !item.waiting;
  switch (step.kind) {
    case 'thought':
      return step.item.streaming ? step.item.startedAt : null;
    case 'group': {
      const first = step.items[0];
      return first && step.items.some(runs) ? ranFrom(first) : null;
    }
    case 'denial':
      return null;
    case 'call':
      return runs(step.item) ? ranFrom(step.item) : null;
    default:
      return step.item.phase === 'running' ? step.item.startedAt : null;
  }
}

/** What came of it, in a word: lines, files, results, an exit code (a thought's time is its word). */
export function stepFacts(step: Step, t: T, cwd: string | null): string[] {
  if (step.kind !== 'call' || step.item.denial) return [];
  const item = step.item;
  if (item.toolKind === 'read') {
    const lines = readLines(item);
    return lines ? [lines] : [];
  }
  const out: string[] = [];
  const note = callView(item, cwd).note;
  if (note) out.push(t(note.key, { count: note.count ?? 0, name: note.name ?? '' }));
  const code = exitCode(item);
  if (code !== null) out.push(t('work.exit', { code }));
  return out;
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
    case 'thought':
      return step.item.streaming ? 'working' : null;
    case 'group':
      if (step.items.some((i) => i.phase === 'running')) return 'working';
      return step.items.some((i) => i.phase === 'failed') ? 'failed' : null;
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
