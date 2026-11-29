// The Agents panel's model: who works for a
// chat, on what, right now. It joins the CLI's task registry (not its own housekeeping, not page
// fetches), the rows of its live set the registry does not know (`stop_task` takes those too), and
// the chat's subagents of any depth that have no task, into a tree by parent: Working (agents,
// workflows, MCP tasks, cloud sessions and tasks of an unknown kind that run), Commands (background
// commands and watchers: those that run, then those that ended, newest first), Scheduled (pending
// schedules) and Finished (agents and workflows that ended, newest first). A command of the turn
// itself is never listed. A workflow brings its phases, the ones it is in and where it ended
// (`phases.ts`). Pure functions over what the stores hold; the views tick the clock. Nothing here
// writes anything.

import { MAX_PHASES, workflowPlan } from '$lib/activity/workflow';
import { agentFacts } from '$lib/chat/cards';
import type { LiveTask, ScheduledJob, TaskKind, WorkflowAgents, WorkflowProgress } from '$lib/chat/events';
import { MOVABLE_TOOLS } from '$lib/chat/live';
import { isPage } from '$lib/chat/steps';
import type { ChatItem, SubagentItem, ToolItem } from '$lib/chat/timeline.svelte';
import {
  baseName,
  fetchTarget,
  hostOf,
  mcpServerName,
  mcpToolName,
  relativePath,
  toolView,
} from '$lib/chat/tools';
import type { Value } from '$lib/ipc/client';
import type { InteractionRequest } from '$lib/runtime/types';
import type { BackgroundTask } from '$lib/stores/activity.svelte';
import { agentTokens, type AgentUsage } from '$lib/usage/tokens';
import {
  currentPhase,
  endPhase,
  finishedAgents,
  workflowPhases,
  type CurrentPhase,
  type EndPhase,
  type PhaseRow,
} from './phases';

/** Finished, and the commands that ended, show the last 50, then "Show all". */
export const FINISHED_MAX = 50;
/** Steps shows the newest 100, then "Show all". */
export const STEPS_MAX = 100;

/**
 * Background commands stop after 30 minutes in `-p`, which counts as unattended, or at their
 * call's own `timeout` when that is longer, up to 2 hours (tools-reference "Bash tool behavior").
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

/** When a background command that started then stops on its own. */
export function commandStopsAt(startedAt: number, timeoutMs: number | null): number {
  return startedAt + Math.min(BACKGROUND_LIMIT_MAX_MS, Math.max(BACKGROUND_LIMIT_MS, timeoutMs ?? 0));
}

export type AgentState = 'working' | 'needsYou' | 'done' | 'failed' | 'stopped';
export type CommandState = 'working' | 'done' | 'failed' | 'stopped';

/** An agent, a workflow, an MCP task, a cloud session or a task of an unknown kind. */
export interface AgentNode {
  readonly type: 'agent';
  /** Its task id, else its call's id. */
  key: string;
  taskId: string | null;
  callId: string | null;
  kind: 'agent' | 'workflow' | 'mcp' | 'remote' | 'other';
  title: string;
  /** The agent's type ("Explore"), its title's tooltip. */
  agentType: string | null;
  state: AgentState;
  /** Its Stop went out and its end has not come. */
  stopping: boolean;
  /** It waits out an API error. */
  retrying: boolean;
  tokens: number | null;
  /** The model's id, when known. */
  model: string | null;
  /** When it started; null for a task only the live set names. */
  startedAt: number | null;
  endedAt: number | null;
  /** How long it ran, when its end said. */
  durationMs: number | null;
  prompt: string | null;
  /** Its own answer (Markdown), once it ended with one. */
  report: string | null;
  /** Why it failed. */
  error: string | null;
  /** The tool its last progress named (a task without frames in the chat; never a workflow's). */
  lastTool: string | null;
  /** A workflow's call input (its plan). */
  input: Value;
  /** A workflow's phases (at most MAX_PHASES), how each stands; empty for anything else. */
  phases: PhaseRow[];
  /** Phases past those listed. */
  morePhases: number;
  /** The phases a working workflow is in, when its progress says. */
  phase: CurrentPhase | null;
  /** Where a workflow that failed or was stopped ended, when its progress says. */
  endedIn: EndPhase | null;
  /** A workflow's agents of all its phases (and of none), when its progress says. */
  runAgents: WorkflowAgents | null;
  /** Its call in the chat (a subagent, a workflow's call): what ran under it are its steps. */
  item: SubagentItem | ToolItem | null;
  /** Who started it; null: the chat. */
  parent: AgentNode | null;
  /** In Working: the agents it started that work. */
  children: AgentNode[];
}

/** A background command or watcher. */
export interface CommandNode {
  readonly type: 'command';
  key: string;
  taskId: string | null;
  callId: string | null;
  kind: 'command' | 'watcher';
  /**
   * The command line its call ran, all of it; null when its call is not in the chat (the CLI
   * streams no call of a workflow's agents, only their tasks).
   */
  command: string | null;
  /**
   * What it is for: its call's description, else the CLI's name of its task where that is not
   * the command itself (the CLI names a task by its call's description, else by its command).
   */
  description: string;
  state: CommandState;
  stopping: boolean;
  startedAt: number | null;
  endedAt: number | null;
  /** When it stops on its own (running shells). */
  stopsAt: number | null;
  parent: AgentNode | null;
}

/** A pending wakeup or cron. */
export interface ScheduleNode {
  readonly type: 'schedule';
  key: string;
  job: ScheduledJob;
  /** What it will ask, all of it; null when its call is not in the chat. */
  prompt: string | null;
  parent: AgentNode | null;
}

export type AnyNode = AgentNode | CommandNode | ScheduleNode;

export interface AgentsView {
  /** The roots of the tree that works, oldest first; their working children hang off them. */
  working: AgentNode[];
  /** Background commands and watchers: those that run, oldest first, then those that ended, newest first. */
  commands: CommandNode[];
  /** Pending schedules, the next first. */
  scheduled: ScheduleNode[];
  /** Agents and workflows that ended, newest first (all of them; the list shows FINISHED_MAX). */
  finished: AgentNode[];
  /** Every node by its key, by its task id and by its call id. */
  find(key: string): AnyNode | undefined;
}

/** What is read of a chat (a LiveSession is one). */
export interface AgentsSource {
  readonly parts: {
    readonly activity: {
      readonly tasks: ReadonlyMap<string, BackgroundTask>;
      readonly liveTasks: readonly LiveTask[];
      readonly schedule: readonly ScheduledJob[];
      readonly stopping: readonly string[];
      readonly agentUsage: ReadonlyMap<string, AgentUsage>;
    };
  };
  readonly timeline: {
    readonly agents: readonly SubagentItem[];
    get(key: string): ChatItem | undefined;
  };
  readonly openCards: readonly { readonly request: Pick<InteractionRequest, 'payload'> }[];
}

type Obj = Record<string, Value>;
const obj = (v: Value | undefined): Obj | null =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v) ? v : null;
const str = (v: Value | undefined): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

/** The first line with something on it. */
export function firstLine(text: string): string {
  return (text.split(/\r?\n/u).find((l) => l.trim() !== '') ?? '').trim();
}

/** A command's row in the list: its command line's first line, else what it is for. */
export function commandTitle(node: Pick<CommandNode, 'command' | 'description'>): string {
  return firstLine(node.command ?? '') || firstLine(node.description);
}

const AGENT_KINDS: Readonly<Record<TaskKind, AgentNode['kind'] | null>> = {
  agent: 'agent',
  workflow: 'workflow',
  mcp: 'mcp',
  remote: 'remote',
  other: 'other',
  shell: null,
  monitor: null,
};

const ended = (status: BackgroundTask['status']): AgentState =>
  status === 'completed' ? 'done' : status === 'failed' ? 'failed' : 'stopped';

/** A task the panel lists: not the CLI's own housekeeping, not a page fetch. */
function listed(source: AgentsSource, task: BackgroundTask): boolean {
  if (task.ambient || task.subagentType === 'web-fetch') return false;
  const call = task.toolUseId ? source.timeline.get(task.toolUseId) : undefined;
  return !(call?.kind === 'subagent' && isPage(call));
}

/** The open cards' agents: the task ids and calls they come from. */
function askers(source: AgentsSource): Set<string> {
  const out = new Set<string>();
  for (const card of source.openCards) {
    const p = obj(card.request.payload);
    for (const key of [str(p?.agentId), str(p?.parentToolUseId)]) if (key) out.add(key);
    // A call made inside an agent: the agent is the call's parent.
    const call = str(p?.toolUseId);
    const item = call ? source.timeline.get(call) : undefined;
    if (item && 'parent' in item && item.parent) out.add(item.parent);
  }
  return out;
}

/** The subagent an item is part of: its nearest ancestor that is one. */
function ownerOf(source: AgentsSource, parent: string | null): SubagentItem | null {
  let key = parent;
  for (let guard = 0; key !== null && guard < 64; guard++) {
    const item = source.timeline.get(key);
    if (!item) return null;
    if (item.kind === 'subagent') return item;
    key = 'parent' in item ? item.parent : null;
  }
  return null;
}

function inputOf(item: ChatItem | undefined): Obj | null {
  return item && (item.kind === 'tool' || item.kind === 'subagent') ? obj(item.input) : null;
}

type WorkflowFacts = Pick<AgentNode, 'phases' | 'morePhases' | 'phase' | 'endedIn' | 'runAgents'>;

/** What is not a workflow has no phases. */
const noPhases = (): WorkflowFacts => ({
  phases: [],
  morePhases: 0,
  phase: null,
  endedIn: null,
  runAgents: null,
});

/**
 * A workflow's phases: its progress's, else its plan's, the ones it is in, where it ended, and all
 * its agents.
 */
function phasesOf(input: Value, progress: WorkflowProgress | null, state: AgentState): WorkflowFacts {
  const plan = workflowPlan(input ?? undefined);
  const all = workflowPhases(plan.phases, progress, state, plan.details);
  const planned = !progress || progress.phases.length === 0;
  return {
    phases: all.slice(0, MAX_PHASES),
    morePhases: planned ? plan.morePhases : Math.max(0, all.length - MAX_PHASES),
    phase: currentPhase(all, state),
    endedIn: endPhase(all, state),
    runAgents: progress?.agents ?? null,
  };
}

/** What a scheduling call will ask, all of it. */
export function jobPrompt(job: Pick<ScheduledJob, 'toolUseId'>, get: (key: string) => ChatItem | undefined) {
  const input = job.toolUseId ? inputOf(get(job.toolUseId)) : null;
  return str(input?.prompt) ?? str(input?.reason);
}

/** The Agents panel's lists of a chat. */
export function agentsView(source: AgentsSource): AgentsView {
  const activity = source.parts.activity;
  const asking = askers(source);
  const stopping = new Set(activity.stopping);
  const agents: AgentNode[] = [];
  const commands: CommandNode[] = [];
  /** Nodes by key, task id and call id; the parent of each by what names it. */
  const index = new Map<string, AnyNode>();
  const parentOf = new Map<AnyNode, { task: string | null; call: string | null }>();
  const claimed = new Set<string>();
  const put = (node: AgentNode | CommandNode, parent: { task: string | null; call: string | null }) => {
    for (const key of [node.key, node.taskId, node.callId]) if (key) index.set(key, node);
    parentOf.set(node, parent);
  };

  for (const task of activity.tasks.values()) {
    if (!listed(source, task)) continue;
    const call = task.toolUseId ? source.timeline.get(task.toolUseId) : undefined;
    const item = call?.kind === 'subagent' ? call : null;
    if (item) claimed.add(item.key);
    // The agent or command whose call started it.
    const owner = ownerOf(source, call && 'parent' in call ? call.parent : null);
    const parent = { task: task.parentTaskId, call: owner?.key ?? null };
    const kind = AGENT_KINDS[task.kind];
    if (kind === null) {
      // A command of the turn itself is not listed: it is the chat's own step.
      if (!task.background) continue;
      const input = inputOf(call);
      const running = task.status === 'running';
      const timeout = call?.kind === 'tool' ? callTimeout(call) : null;
      const command = str(input?.command);
      const named = task.title.trim() !== '' && task.title.trim() !== command?.trim() ? task.title : '';
      const node: CommandNode = {
        type: 'command',
        key: task.taskId,
        taskId: task.taskId,
        callId: task.toolUseId,
        kind: task.kind === 'monitor' ? 'watcher' : 'command',
        command,
        description: str(input?.description) ?? named,
        state: running ? 'working' : (ended(task.status) as CommandState),
        stopping: running && stopping.has(task.taskId),
        startedAt: task.startedAt,
        endedAt: task.endedAt,
        stopsAt: running && task.kind === 'shell' ? commandStopsAt(task.startedAt, timeout) : null,
        parent: null,
      };
      commands.push(node);
      put(node, parent);
      continue;
    }
    const usage = task.toolUseId ? activity.agentUsage.get(task.toolUseId) : undefined;
    const facts = agentFacts(item?.result?.structured);
    const launch = agentFacts(item?.launch);
    const final = task.final ? task.usage : null;
    const running = task.status === 'running';
    const input = inputOf(call);
    const state: AgentState = running
      ? asking.has(task.taskId) || (task.toolUseId !== null && asking.has(task.toolUseId))
        ? 'needsYou'
        : 'working'
      : ended(task.status);
    const callInput = call && 'input' in call ? call.input : null;
    const node: AgentNode = {
      type: 'agent',
      key: task.taskId,
      taskId: task.taskId,
      callId: task.toolUseId,
      kind,
      title:
        task.title ||
        str(input?.description) ||
        task.workflowName ||
        task.subagentType ||
        (item?.description ?? '') ||
        (item?.agentType ?? ''),
      agentType: task.subagentType ?? (item?.agentType || null),
      state,
      stopping: running && stopping.has(task.taskId),
      retrying: running && task.retry !== null,
      tokens: agentTokens({
        final: final?.tokens,
        // The call counted its first run only, when the agent was resumed in the background.
        total: task.background ? null : facts?.tokens,
        progress: task.usage?.tokens,
        usage,
      }),
      model: task.model ?? usage?.model ?? launch?.model ?? facts?.model ?? null,
      startedAt: task.startedAt,
      endedAt: running ? null : task.endedAt,
      durationMs: running ? null : final?.durationMs || facts?.durationMs || null,
      // A workflow's `task_started.prompt` is its whole script (2.1.331): never what it was asked.
      prompt: kind === 'workflow' ? null : (str(input?.prompt) ?? task.prompt),
      report: running
        ? null
        : task.report
          ? task.summary
          : item?.report
            ? item.summary
            : !task.background && item?.result?.text.trim()
              ? item.result.text
              : null,
      error: task.status === 'failed' ? (task.error ?? item?.error ?? null) : null,
      // A workflow's progress names the agent that changed last, never a tool.
      lastTool: kind === 'workflow' ? null : task.lastTool,
      input: callInput,
      ...(kind === 'workflow' ? phasesOf(callInput, task.workflow, state) : noPhases()),
      item: item ?? (call?.kind === 'tool' ? call : null),
      parent: null,
      children: [],
    };
    agents.push(node);
    put(node, parent);
  }

  // What the live set lists and the registry does not know: it runs, and Stop takes it.
  for (const live of activity.liveTasks) {
    if (index.has(live.taskId)) continue;
    const kind = AGENT_KINDS[live.kind];
    const parent = { task: live.parentTaskId, call: null };
    if (kind === null) {
      const node: CommandNode = {
        type: 'command',
        key: live.taskId,
        taskId: live.taskId,
        callId: null,
        kind: live.kind === 'monitor' ? 'watcher' : 'command',
        command: null,
        description: live.description,
        state: 'working',
        stopping: stopping.has(live.taskId),
        startedAt: null,
        endedAt: null,
        stopsAt: null,
        parent: null,
      };
      commands.push(node);
      put(node, parent);
      continue;
    }
    const node: AgentNode = {
      type: 'agent',
      key: live.taskId,
      taskId: live.taskId,
      callId: null,
      kind,
      title: live.description || live.subagentType || '',
      agentType: live.subagentType,
      state: asking.has(live.taskId) ? 'needsYou' : 'working',
      stopping: stopping.has(live.taskId),
      retrying: false,
      tokens: null,
      model: null,
      startedAt: null,
      endedAt: null,
      durationMs: null,
      prompt: null,
      report: null,
      error: null,
      lastTool: null,
      input: null,
      ...noPhases(),
      item: null,
      parent: null,
      children: [],
    };
    agents.push(node);
    put(node, parent);
  }

  // The chat's subagents that no task stands for (an agent of the turn itself, of any depth).
  for (const item of source.timeline.agents) {
    if (claimed.has(item.key) || isPage(item) || (item.taskId && index.has(item.taskId))) continue;
    if (index.has(item.key)) continue;
    const facts = agentFacts(item.result?.structured);
    const usage = activity.agentUsage.get(item.key);
    const input = obj(item.input);
    const state: AgentState =
      item.phase === 'running'
        ? asking.has(item.key)
          ? 'needsYou'
          : 'working'
        : item.taskStatus === 'stopped'
          ? 'stopped'
          : item.phase === 'failed'
            ? 'failed'
            : 'done';
    const node: AgentNode = {
      type: 'agent',
      key: item.key,
      taskId: null,
      callId: item.key,
      kind: 'agent',
      title: item.description || str(input?.description) || item.agentType,
      agentType: item.agentType || null,
      state,
      stopping: false,
      retrying: false,
      tokens: agentTokens({ total: facts?.tokens, usage }),
      model: usage?.model ?? agentFacts(item.launch)?.model ?? facts?.model ?? null,
      startedAt: item.startedAt,
      endedAt: null,
      durationMs: facts?.durationMs ?? null,
      prompt: str(input?.prompt),
      report:
        item.phase === 'done'
          ? item.report
            ? item.summary
            : item.result?.text.trim()
              ? item.result.text
              : null
          : null,
      error: state === 'failed' ? item.error : null,
      lastTool: null,
      input: item.input,
      ...noPhases(),
      item,
      parent: null,
      children: [],
    };
    agents.push(node);
    put(node, { task: null, call: ownerOf(source, item.parent)?.key ?? null });
  }

  // Parents: by the parent's task, else by the agent whose call started it; never itself, and
  // never round in a circle (such a node starts the tree itself).
  const agentOf = (key: string | null): AgentNode | null => {
    const node = key ? index.get(key) : undefined;
    return node?.type === 'agent' ? node : null;
  };
  for (const node of [...agents, ...commands]) {
    const by = parentOf.get(node);
    const parent = agentOf(by?.task ?? null) ?? agentOf(by?.call ?? null);
    if (parent && parent !== node) node.parent = parent;
  }
  for (const node of agents) {
    const seen = new Set<AgentNode>([node]);
    for (let up = node.parent; up; up = up.parent) {
      if (seen.has(up)) {
        node.parent = null;
        break;
      }
      seen.add(up);
    }
  }

  const works = (node: AgentNode) => node.state === 'working' || node.state === 'needsYou';
  const byStart = (a: { startedAt: number | null }, b: { startedAt: number | null }) =>
    (a.startedAt ?? Number.MAX_SAFE_INTEGER) - (b.startedAt ?? Number.MAX_SAFE_INTEGER);
  const working = agents.filter(works).sort(byStart);
  const roots: AgentNode[] = [];
  for (const node of working) {
    // A child whose parent ended stands on its own.
    if (node.parent && works(node.parent)) node.parent.children.push(node);
    else roots.push(node);
  }

  const schedules: ScheduleNode[] = [...activity.schedule]
    .sort((a, b) => (a.nextFireAt ?? Number.MAX_SAFE_INTEGER) - (b.nextFireAt ?? Number.MAX_SAFE_INTEGER))
    .map((job) => {
      const call = job.toolUseId ? source.timeline.get(job.toolUseId) : undefined;
      const owner = ownerOf(source, call && 'parent' in call ? call.parent : null);
      const node: ScheduleNode = {
        type: 'schedule',
        key: job.id,
        job,
        prompt: jobPrompt(job, (key) => source.timeline.get(key)),
        parent: agentOf(owner?.key ?? null),
      };
      index.set(job.id, node);
      return node;
    });

  const end = (n: AgentNode | CommandNode) => n.endedAt ?? n.startedAt ?? 0;
  const newest = (a: AgentNode | CommandNode, b: AgentNode | CommandNode) => end(b) - end(a);
  return {
    working: roots,
    commands: [
      ...commands.filter((c) => c.state === 'working').sort(byStart),
      ...commands.filter((c) => c.state !== 'working').sort(newest),
    ],
    scheduled: schedules,
    finished: agents.filter((a) => !works(a)).sort(newest),
    find: (key) => index.get(key),
  };
}

/** How long an agent ran, or runs at `now`: its own count once it ended; null without a start. */
export function agentTime(
  node: Pick<AgentNode, 'state' | 'startedAt' | 'endedAt' | 'durationMs'>,
  now: number,
): number | null {
  if (node.startedAt === null) return null;
  if (node.state === 'working' || node.state === 'needsYou') return Math.max(0, now - node.startedAt);
  if (node.durationMs !== null) return node.durationMs;
  return node.endedAt === null ? null : Math.max(0, node.endedAt - node.startedAt);
}

/** How long a command runs at `now`, or ran once it ended; null without its times. */
export function commandTime(
  node: Pick<CommandNode, 'state' | 'startedAt' | 'endedAt'>,
  now: number,
): number | null {
  if (node.startedAt === null) return null;
  if (node.state === 'working') return Math.max(0, now - node.startedAt);
  return node.endedAt === null ? null : Math.max(0, node.endedAt - node.startedAt);
}

/** The rows of Working in order, each with its level and the lines it draws (AgentRow). */
export interface TreeRow {
  node: AgentNode;
  level: number;
  /** For each level above its own: that line goes on below this row. */
  bars: boolean[];
  last: boolean;
}

export function treeRows(roots: readonly AgentNode[]): TreeRow[] {
  const out: TreeRow[] = [];
  const walk = (nodes: readonly AgentNode[], level: number, bars: boolean[]) => {
    nodes.forEach((node, i) => {
      const last = i === nodes.length - 1;
      out.push({ node, level, bars, last });
      // Level 1 hangs off its root's card row, which draws its own line down.
      walk(node.children, level + 1, level === 0 ? [] : [...bars, !last]);
    });
  };
  walk(roots, 0, []);
  return out;
}

/** Everything a node started that works, the deepest first, then the node: the order Stop goes. */
export function subtree(node: AgentNode): AgentNode[] {
  const out: AgentNode[] = [];
  const seen = new Set<AgentNode>();
  const walk = (n: AgentNode) => {
    if (seen.has(n)) return;
    seen.add(n);
    for (const child of n.children) walk(child);
    out.push(n);
  };
  walk(node);
  return out;
}

/**
 * What "Stop all" stops, as the panel lists it: every running row of Working (its tree) and every
 * command that runs, that has a task and whose Stop has not gone out already.
 */
export function stoppables(view: AgentsView): (AgentNode | CommandNode)[] {
  const agents = treeRows(view.working).map((row) => row.node);
  const commands = view.commands.filter((n) => n.state === 'working');
  return [...agents, ...commands].filter((n) => n.taskId !== null && !n.stopping);
}

/** The order the Stops of `nodes` go in: what an agent started before the agent, then the commands. */
export function stopOrder(view: AgentsView, nodes: readonly (AgentNode | CommandNode)[]): string[] {
  const asked = new Set(nodes);
  return [...view.working.flatMap(subtree), ...view.commands].flatMap((n) =>
    asked.has(n) && n.taskId !== null ? [n.taskId] : [],
  );
}

/**
 * Anything works for the chat: an agent, a workflow, an MCP task, a cloud session or a command, as
 * the panel lists them. A watcher alone waits for something to happen, and a schedule for its time:
 * neither works. A subagent a task stands for works as long as its task does (the CLI's live set,
 * never its start and end).
 */
export function agentsBusy(source: AgentsSource): boolean {
  const activity = source.parts.activity;
  if (activity.liveTasks.some((t) => t.kind !== 'monitor')) return true;
  const claimed = new Set<string>();
  for (const task of activity.tasks.values()) {
    if (!listed(source, task)) continue;
    claimed.add(task.taskId);
    if (task.toolUseId) claimed.add(task.toolUseId);
    if (task.status !== 'running' || task.kind === 'monitor') continue;
    if (task.background || AGENT_KINDS[task.kind] !== null) return true;
  }
  // The agents of the turn itself, which no task stands for.
  return source.timeline.agents.some(
    (a) =>
      a.phase === 'running' &&
      !isPage(a) &&
      !claimed.has(a.key) &&
      !(a.taskId !== null && claimed.has(a.taskId)),
  );
}

// ---- What an agent does now (its second line) ----

export type NowLine =
  | { kind: 'stopping' }
  | { kind: 'waits' }
  | { kind: 'retrying' }
  | { kind: 'waitingFor'; title: string }
  | { kind: 'waitingForMany'; count: number }
  | { kind: 'phase'; phase: CurrentPhase }
  | { kind: 'workflowAgents'; finished: number; total: number }
  | { kind: 'call'; item: ToolItem }
  | { kind: 'thinking' }
  | { kind: 'writing' }
  | { kind: 'using'; tool: string }
  | { kind: 'starting' };

/**
 * What a working agent does now: stopping; waiting for the user; waiting out an API error; the
 * phases a workflow is in, or how many of its agents finished when it has no phases; waiting for
 * the agents its last calls started; its last call (it stays until the next one starts, so fast
 * reads do not flicker); thinking; writing; the tool its progress named; starting.
 */
export function nowLine(node: AgentNode, view: Pick<AgentsView, 'find'>): NowLine {
  if (node.stopping) return { kind: 'stopping' };
  if (node.state === 'needsYou') return { kind: 'waits' };
  if (node.retrying) return { kind: 'retrying' };
  if (node.phase) return { kind: 'phase', phase: node.phase };
  if (node.runAgents && node.runAgents.total > 0)
    return { kind: 'workflowAgents', finished: finishedAgents(node.runAgents), total: node.runAgents.total };
  const children = node.item?.children ?? [];
  // The agents its last calls started, while they work.
  const started: string[] = [];
  for (let i = children.length - 1; i >= 0; i--) {
    const child = children[i];
    if (!child || child.kind === 'thinking' || child.kind === 'text') continue;
    if (child.kind !== 'subagent' || isPage(child)) break;
    const sub = view.find(child.key) ?? (child.taskId ? view.find(child.taskId) : undefined);
    const works =
      sub?.type === 'agent' ? sub.state === 'working' || sub.state === 'needsYou' : child.phase === 'running';
    if (works) started.push(sub?.type === 'agent' ? sub.title : child.description || child.agentType);
  }
  if (started.length === 1) return { kind: 'waitingFor', title: started[0] ?? '' };
  if (started.length > 1) return { kind: 'waitingForMany', count: started.length };
  const call = children.findLast((c): c is ToolItem => c.kind === 'tool' && !c.provisional);
  if (call) return { kind: 'call', item: call };
  const last = children.at(-1);
  if (last?.kind === 'thinking') return { kind: 'thinking' };
  if (last?.kind === 'text') return { kind: 'writing' };
  if (node.lastTool) return { kind: 'using', tool: node.lastTool };
  return { kind: 'starting' };
}

/** What the words of a call need: its kind of word and what it acted on, without folders. */
export interface CallWords {
  word:
    'read' | 'search' | 'glob' | 'list' | 'run' | 'edit' | 'write' | 'open' | 'webSearch' | 'plan' | 'use';
  target: string;
}

const PLANNING = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet']);

export function callWords(item: Pick<ToolItem, 'name' | 'toolKind' | 'input'>): CallWords {
  const f = obj(item.input) ?? {};
  const path = str(f.file_path) ?? str(f.notebook_path) ?? str(f.path);
  const name = (p: string | null) => (p ? baseName(p) : item.name);
  if (PLANNING.has(item.name) || item.toolKind === 'todo' || item.toolKind === 'checklist')
    return { word: 'plan', target: '' };
  switch (item.toolKind) {
    case 'read':
      return { word: 'read', target: name(path) };
    case 'edit':
      return { word: 'edit', target: name(path) };
    case 'write':
      return { word: 'write', target: name(path) };
    case 'bash':
      // A shell's output, its stop or a watcher is no command it runs.
      if (!MOVABLE_TOOLS.has(item.name)) return { word: 'use', target: item.name };
      return { word: 'run', target: firstLine(str(f.command) ?? '') || item.name };
    case 'search':
      if (item.name === 'LS') return { word: 'list', target: path ? baseName(path) : '' };
      if (item.name === 'Glob') return { word: 'glob', target: str(f.pattern) ?? '' };
      if (item.name === 'Grep') return { word: 'search', target: str(f.pattern) ?? '' };
      return { word: 'use', target: item.name };
    case 'web':
      if (item.name === 'WebSearch' || item.name === 'web_search')
        return { word: 'webSearch', target: str(f.query) ?? '' };
      return { word: 'open', target: hostOf(str(f.url) ?? '') };
    case 'skill': {
      const skill = (str(f.skill) ?? str(f.name) ?? '').replace(/^\//u, '');
      return { word: 'use', target: skill || item.name };
    }
    case 'mcp':
      return { word: 'use', target: mcpToolName(item.name) };
    default:
      return { word: 'use', target: item.name };
  }
}

const asTool = (item: Pick<ToolItem, 'name' | 'toolKind' | 'input'>) => ({
  name: item.name,
  kind: item.toolKind,
  input: item.input,
  phase: 'running' as const,
  result: null,
  mcpServer: null,
});

// ---- Steps ----

export interface AgentStep {
  key: string;
  item: ToolItem | SubagentItem;
  /** Since the agent started, ms; null when its start is not known. */
  at: number | null;
  /** The tool's name ("Read", "Agent"). */
  name: string;
  /** What it acted on: a path from the chat's folder, a pattern, a command's first line. */
  target: string;
  failed: boolean;
}

/** An agent's calls, newest first. */
export function stepsOf(node: AgentNode, cwd: string | null): AgentStep[] {
  const out: AgentStep[] = [];
  for (const child of node.item?.children ?? []) {
    if (child.kind !== 'tool' && child.kind !== 'subagent') continue;
    if (child.kind === 'tool' && child.provisional) continue;
    out.push({
      key: child.key,
      item: child,
      at: node.startedAt === null ? null : Math.max(0, child.startedAt - node.startedAt),
      name: child.kind === 'subagent' ? (isPage(child) ? 'WebFetch' : 'Agent') : stepName(child),
      target: child.kind === 'subagent' ? subagentTarget(child) : stepTarget(child, cwd),
      failed: child.phase === 'failed',
    });
  }
  return out.reverse();
}

/** A call's own name: an MCP tool's without its server. */
export function stepName(item: Pick<ToolItem, 'name' | 'toolKind'>): string {
  return item.toolKind === 'mcp' ? mcpToolName(item.name) : item.name;
}

function subagentTarget(item: SubagentItem): string {
  if (isPage(item)) return fetchTarget(item.input)?.host ?? item.description;
  return item.description || item.agentType;
}

/** What a step acted on: a file's path from the chat's folder, a pattern, a command's first line. */
export function stepTarget(
  item: Pick<ToolItem, 'name' | 'toolKind' | 'input' | 'mcpServer'>,
  cwd: string | null,
): string {
  const f = obj(item.input) ?? {};
  const path = str(f.file_path) ?? str(f.notebook_path) ?? str(f.path);
  if (['read', 'edit', 'write'].includes(item.toolKind)) return path ? relativePath(path, cwd) : '';
  if (item.toolKind === 'search' && item.name === 'LS') return path ? relativePath(path, cwd) : '';
  // An MCP tool acts on its server's things: the server says where.
  if (item.toolKind === 'mcp') return mcpServerName(item.name, item.mcpServer);
  return toolView(asTool(item), cwd).target;
}
