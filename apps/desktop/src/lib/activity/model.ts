// The Activity view's model (docs/design/activity.md, W3-01a): the activity line's state in
// ux-audit P0-2's precedence, the Running tree of the CLI's tasks (by `parentTaskId`,
// orchestration §4), the Finished list (the last 50), the foreground calls that may move to
// the background, and the counts of background work (from the CLI's live set, never from
// start and end pairs, brief §8.5). Pure functions over what the stores hold; the views
// tick the clock. Nothing here writes anything.

import { agentFacts } from '$lib/chat/cards';
import type { LiveTask, ScheduledJob, TaskKind } from '$lib/chat/events';
import type { ChatItem, SubagentItem, ToolItem } from '$lib/chat/timeline.svelte';
import type { BackgroundTask } from '$lib/stores/activity.svelte';
import { agentTokens, type AgentUsage } from '$lib/usage/tokens';

/** The Finished section keeps the last 50 ended tasks (roadmap W3-01a). */
export const FINISHED_MAX = 50;

/**
 * Background commands stop after 30 minutes in `-p`, which counts as unattended, or at their
 * call's own `timeout` when that is longer, up to 2 hours (tools-reference "Bash tool
 * behavior"; orchestration §2.2). Shown on shell rows.
 */
export const BACKGROUND_LIMIT_MS = 30 * 60_000;
export const BACKGROUND_LIMIT_MAX_MS = 2 * 60 * 60_000;

/** The `timeout` a command's call asked for (Bash, PowerShell), in ms. */
export function callTimeout(call: ChatItem | undefined): number | null {
  if (call?.kind !== 'tool' || !MOVABLE_TOOLS.has(call.name)) return null;
  const input = call.input;
  const raw = input !== null && typeof input === 'object' && !Array.isArray(input) ? input.timeout : null;
  // A number, or its digits.
  const ms = typeof raw === 'string' ? Number(raw) : raw;
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : null;
}

/** What a foreground Agent call's result counted (`structured.totalTokens`). */
export function callTokens(call: ChatItem | undefined): number | null {
  return call?.kind === 'subagent' ? (agentFacts(call.result?.structured)?.tokens ?? null) : null;
}

/** When a background command that started then stops on its own. */
export function commandStopsAt(startedAt: number, timeoutMs: number | null): number {
  return startedAt + Math.min(BACKGROUND_LIMIT_MAX_MS, Math.max(BACKGROUND_LIMIT_MS, timeoutMs ?? 0));
}

/** "Run in background" shows once a foreground Bash or Agent call ran this long (ux-patterns §2). */
export const RUN_IN_BACKGROUND_AFTER_MS = 2_000;

/** The calls the CLI can move to the background (`background_tasks`, Ctrl+B). */
const MOVABLE_TOOLS = new Set(['Bash', 'PowerShell']);

/** What the activity line says, highest precedence first (ux-audit P0-2). */
export type LineState =
  /** A card waits for the user: "Waiting for you · Bash [Show]". */
  | { kind: 'waiting'; tool: string; requestId: string; count: number }
  /** A main-thread tool call runs: "Running cargo test · 41s". */
  | { kind: 'tool'; item: ToolItem; since: number }
  /** A foreground subagent runs: "Agent Explore · 3 tools · 12s". */
  | { kind: 'agent'; item: SubagentItem; since: number }
  /** "Thinking · 14s · ~2.3k tokens". */
  | { kind: 'thinking'; since: number; tokens: number | null }
  /** "Writing · ↓ 840 tokens". */
  | { kind: 'writing'; tokens: number }
  | { kind: 'compacting' }
  /** "Retrying 2/10 in 8s". */
  | { kind: 'retrying'; attempt: number | null; max: number | null; at: number | null }
  /** "1 message queued". */
  | { kind: 'queued'; count: number }
  /** Nothing more specific: "Working 14s · ↓ 3.4k tokens" (wave 1's indicator). */
  | { kind: 'working'; since: number | null; tokens: number };

export interface LineFacts {
  /** A turn runs (Send is Stop). */
  working: boolean;
  /** The open cards, oldest first: their request and the tool they ask about. */
  cards: readonly { requestId: string; tool: string }[];
  /** The timeline's top-level items. */
  items: readonly ChatItem[];
  turnStartedAt: number | null;
  turnOutput: number;
  retrying: { attempt: number | null; maxRetries: number | null; at?: number | null } | null;
  queued: number;
}

/** The items of the turn that runs now: after the last user message, footer or failure. */
export function currentTurn(items: readonly ChatItem[]): readonly ChatItem[] {
  for (let i = items.length - 1; i >= 0; i--) {
    const kind = items[i]?.kind;
    if (kind === 'user' || kind === 'turn' || kind === 'failed') return items.slice(i + 1);
  }
  return items;
}

function findLast<T extends ChatItem>(items: readonly ChatItem[], test: (i: ChatItem) => i is T): T | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item && test(item)) return item;
  }
  return null;
}

const runningTool = (i: ChatItem): i is ToolItem =>
  i.kind === 'tool' && i.parent === null && i.phase === 'running' && !i.waiting && !i.provisional;
const runningAgent = (i: ChatItem): i is SubagentItem =>
  i.kind === 'subagent' && i.phase === 'running' && !i.background;

/** Compaction runs: the turn's last compaction notice is its start. */
function compacting(turn: readonly ChatItem[]): boolean {
  for (let i = turn.length - 1; i >= 0; i--) {
    const item = turn[i];
    if (item?.kind === 'notice' && (item.notice === 'compacting' || item.notice === 'compacted'))
      return item.notice === 'compacting';
  }
  return false;
}

/** The line's state, or null when no turn runs and no card waits. */
export function lineState(f: LineFacts): LineState | null {
  const card = f.cards[0];
  if (card) return { kind: 'waiting', tool: card.tool, requestId: card.requestId, count: f.cards.length };
  if (!f.working) return null;
  const turn = currentTurn(f.items);
  const tool = findLast(turn, runningTool);
  if (tool) return { kind: 'tool', item: tool, since: tool.startedAt };
  const agent = findLast(turn, runningAgent);
  if (agent) return { kind: 'agent', item: agent, since: agent.startedAt };
  const last = turn.at(-1);
  if (last?.kind === 'thinking' && last.streaming)
    return { kind: 'thinking', since: last.startedAt, tokens: last.tokens };
  if (last?.kind === 'text' && last.streaming) return { kind: 'writing', tokens: f.turnOutput };
  if (compacting(turn)) return { kind: 'compacting' };
  if (f.retrying)
    return {
      kind: 'retrying',
      attempt: f.retrying.attempt,
      max: f.retrying.maxRetries,
      at: f.retrying.at ?? null,
    };
  if (f.queued > 0) return { kind: 'queued', count: f.queued };
  return { kind: 'working', since: f.turnStartedAt, tokens: f.turnOutput };
}

/** Background work by kind, as the line and the tab header count it. */
export interface Count {
  kind: TaskKind | 'scheduled';
  count: number;
}

/** The order counts read in ("2 agents · 1 command · 1 scheduled"). */
export const COUNT_ORDER: readonly Count['kind'][] = [
  'agent',
  'workflow',
  'shell',
  'monitor',
  'mcp',
  'remote',
  'other',
  'scheduled',
];

/** The counts from the CLI's live set (ambient tasks are not listed) and the pending jobs. */
export function backgroundCounts(live: readonly LiveTask[], schedule: readonly ScheduledJob[]): Count[] {
  // A local tally, not state.
  const by = new Map<Count['kind'], number>();
  for (const task of live) by.set(task.kind, (by.get(task.kind) ?? 0) + 1);
  if (schedule.length > 0) by.set('scheduled', schedule.length);
  return COUNT_ORDER.flatMap((kind) => {
    const count = by.get(kind) ?? 0;
    return count > 0 ? [{ kind, count }] : [];
  });
}

/** One row of the Running tree and the tasks it spawned. */
export interface TaskNode {
  task: BackgroundTask;
  children: TaskNode[];
  /** Its depth in the shown tree (0 for a root). */
  level: number;
  /** Running tasks below it, nested ones included (a parent's Stop ends them too). */
  descendants: number;
}

const byStart = (a: BackgroundTask, b: BackgroundTask) => a.startedAt - b.startedAt;

/**
 * The running tasks (not ambient) as a tree that follows `parentTaskId`. A task whose
 * parent is not running (or not known) is a root, so nothing running is ever hidden.
 */
export function runningTree(tasks: Iterable<BackgroundTask>): TaskNode[] {
  const running = [...tasks].filter((t) => t.status === 'running' && !t.ambient).sort(byStart);
  const ids = new Set(running.map((t) => t.taskId));
  // A local index, not state.
  const kids = new Map<string, BackgroundTask[]>();
  const roots: BackgroundTask[] = [];
  for (const task of running) {
    const parent = task.parentTaskId;
    if (parent && parent !== task.taskId && ids.has(parent)) {
      const list = kids.get(parent) ?? [];
      list.push(task);
      kids.set(parent, list);
    } else roots.push(task);
  }
  const placed = new Set<string>();
  const node = (task: BackgroundTask, level: number): TaskNode => {
    placed.add(task.taskId);
    const children = (kids.get(task.taskId) ?? [])
      .filter((c) => !placed.has(c.taskId))
      .map((c) => node(c, level + 1));
    const descendants = children.reduce((n, c) => n + 1 + c.descendants, 0);
    return { task, children, level, descendants };
  };
  const tree = roots.map((t) => node(t, 0));
  // A cycle in the parents (never reported, but not trusted): its tasks become roots.
  for (const task of running) if (!placed.has(task.taskId)) tree.push(node(task, 0));
  return tree;
}

/** The tree as rows in order, with the guide lines each row draws. */
export function flatten(tree: readonly TaskNode[]): TaskNode[] {
  const out: TaskNode[] = [];
  const walk = (nodes: readonly TaskNode[]) => {
    for (const n of nodes) {
      out.push(n);
      walk(n.children);
    }
  };
  walk(tree);
  return out;
}

/** The ended tasks (not ambient), newest first, at most FINISHED_MAX. */
export function finishedTasks(tasks: Iterable<BackgroundTask>): BackgroundTask[] {
  return [...tasks]
    .filter((t) => t.status !== 'running' && !t.ambient)
    .sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt))
    .slice(0, FINISHED_MAX);
}

/** A foreground call of the running turn that the CLI may move to the background. */
export interface ForegroundCall {
  toolUseId: string;
  kind: 'shell' | 'agent';
  item: ToolItem | SubagentItem;
  since: number;
}

/**
 * The running main-thread Bash, PowerShell and Agent calls of the turn (they are not in
 * the CLI's task set unless it reported one: a task already shows as its own row).
 */
export function foregroundCalls(
  items: readonly ChatItem[],
  tasks: Iterable<BackgroundTask>,
): ForegroundCall[] {
  const taskCalls = new Set([...tasks].map((t) => t.toolUseId).filter((x): x is string => !!x));
  const out: ForegroundCall[] = [];
  for (const item of currentTurn(items)) {
    if (taskCalls.has(item.key)) continue;
    if (runningTool(item) && MOVABLE_TOOLS.has(item.name))
      out.push({ toolUseId: item.key, kind: 'shell', item, since: item.startedAt });
    else if (runningAgent(item))
      out.push({ toolUseId: item.key, kind: 'agent', item, since: item.startedAt });
  }
  return out;
}

/** Whether "Run in background" applies to a running call now. */
export function canMoveToBackground(since: number, now: number): boolean {
  return now - since >= RUN_IN_BACKGROUND_AFTER_MS;
}

/** What a task row shows besides its name. */
export interface TaskFacts {
  tools: number | null;
  tokens: number | null;
  elapsedMs: number;
  /** When a background shell stops on its own (`commandStopsAt`), or null. */
  stopsAt: number | null;
}

/**
 * The facts of a task: `usage` is what its responses used (`SessionActivity.usageOf`, which a
 * reload keeps), `total` and `timeoutMs` its call's (`callTokens`, `callTimeout`). A task that
 * ended without a count of its own shows what was known of it, not only its last progress.
 */
export function taskFacts(
  task: BackgroundTask,
  now: number,
  known: { usage?: AgentUsage; total?: number | null; timeoutMs?: number | null } = {},
): TaskFacts {
  const usage = task.usage;
  const final = task.final ? usage : null;
  const until = task.status === 'running' ? now : (task.endedAt ?? task.startedAt);
  return {
    tools: usage && usage.toolUses > 0 ? usage.toolUses : null,
    tokens: agentTokens({
      final: final?.tokens,
      // The call counted its first run only, when the agent was resumed in the background.
      total: task.background ? null : known.total,
      progress: usage?.tokens,
      usage: known.usage,
    }),
    elapsedMs: final?.durationMs || Math.max(usage?.durationMs ?? 0, until - task.startedAt, 0),
    stopsAt:
      task.status === 'running' && task.kind === 'shell' && task.background
        ? commandStopsAt(task.startedAt, known.timeoutMs ?? null)
        : null,
  };
}

/** A task Stop confirms first (agents and workflows: their work so far is lost). */
export function stopConfirms(kind: TaskKind): boolean {
  return kind === 'agent' || kind === 'workflow' || kind === 'remote';
}

/** A shell's or watcher's output can be read (agents and workflows show in the chat). */
export function hasOutput(kind: TaskKind): boolean {
  return kind === 'shell' || kind === 'monitor';
}

/** Elapsed time as a clock: "41s", "1:42", "1:02:03". */
export function formatElapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const total = Math.floor(ms / 1000);
  if (total < 60) return `${total}s`;
  const s = String(total % 60).padStart(2, '0');
  const m = Math.floor(total / 60);
  if (m < 60) return `${m}:${s}`;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${s}`;
}
