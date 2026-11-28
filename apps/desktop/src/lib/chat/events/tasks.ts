// Background work: the CLI's task registry (started,
// updated, progress, ended), its live set, the subagents moved to the background, tool
// heartbeats, scheduled wakeups and crons, the CLI's session state, and the notes of a
// chat held open by background work or closed to make room for another (both render as
// notice rows). The minimal end of a background agent is here too.

import { i18n } from '$lib/i18n/index.svelte';
import type { ConversationEvent } from './conversation';
import { list, num, obj, str, text } from './read';
import type { EventParsers } from './registry';

/** How a background task ended (`system/task_notification`). */
export type TaskEndStatus = 'completed' | 'failed' | 'stopped';

/** What a task is (from the CLI's `task_type`). */
export type TaskKind = 'shell' | 'agent' | 'workflow' | 'monitor' | 'mcp' | 'remote' | 'other';

/** A task's state from `task_updated` (`killed` is the CLI's word for stopped). */
export type TaskState = 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'killed';

/** Live usage of a task (`task_progress`, `task_notification`). */
export interface TaskUsage {
  tokens: number;
  toolUses: number;
  durationMs: number;
}

/** How many agents of a workflow run stand where. */
export interface WorkflowAgents {
  total: number;
  /** Waiting for a slot. */
  queued: number;
  running: number;
  done: number;
  failed: number;
  /** Cut off by the run's end. */
  stopped: number;
  /** Skipped by the user while the run went on. */
  skipped: number;
}

/** Where one agent of a workflow run stands. */
export type WorkflowAgentState = 'queued' | 'running' | 'done' | 'failed' | 'stopped' | 'skipped';

/** One agent of a workflow run the adapter names under its phase (not a prompt, not a result). */
export interface WorkflowAgentRow {
  /** The CLI's number for it, from 1 in the order the run started them. */
  index: number;
  /** The script's label for it, else its prompt's start ('' when the row had none). */
  label: string;
  state: WorkflowAgentState;
  tokens: number | null;
  startedAt: number | null;
  /** How long it ran, once it ended. */
  durationMs: number | null;
  /** Why it failed. */
  error: string | null;
}

/** One phase of a workflow run as its last progress said (the adapter counts its rows). */
export interface WorkflowPhaseProgress {
  /** The CLI's number for it, from 1 in the order the run named it. */
  index: number;
  title: string;
  /** A child workflow's phase. */
  child: boolean;
  agents: WorkflowAgents;
  tokens: number;
  /** When its first agent started (ms since the epoch), and when its last finished one ended. */
  startedAt: number | null;
  endedAt: number | null;
  /** Some of its agents, in the order the run started them: those at work and those that failed, then the newest. */
  listed: WorkflowAgentRow[];
}

/** A workflow run's phases and agents (`taskProgress`, `taskEnded` of a workflow). */
export interface WorkflowProgress {
  phases: WorkflowPhaseProgress[];
  agents: WorkflowAgents;
}

/** One row of the CLI's live set (`backgroundTasksChanged`; ambient tasks are only counted). */
export interface LiveTask {
  taskId: string;
  runId: string | null;
  kind: TaskKind;
  description: string;
  subagentType: string | null;
  parentTaskId: string | null;
}

/** A pending wakeup or cron (`scheduleChanged`). */
export interface ScheduledJob {
  id: string;
  source: 'wakeup' | 'cron';
  toolUseId: string | null;
  humanSchedule: string | null;
  recurring: boolean;
  /** When it fires next and when it stops counting as pending (ms since the epoch). */
  nextFireAt: number | null;
  expiresAt: number | null;
}

/** The notes this area renders as notice rows. */
type TaskNotice = Extract<ConversationEvent, { type: 'notice' }>;

export type TaskEvent =
  | {
      type: 'taskStarted';
      taskId: string;
      runId: string | null;
      /** The call of this run, and of the task's first run (the subagent block's key). */
      toolUseId: string | null;
      rootToolUseId: string | null;
      parentTaskId: string | null;
      depth: number;
      kind: TaskKind;
      subagentType: string | null;
      workflowName: string | null;
      description: string;
      /** What it was asked (cut at 2000 bytes); null when the CLI did not say. */
      prompt: string | null;
      background: boolean;
      ambient: boolean;
    }
  | {
      type: 'taskUpdated';
      taskId: string;
      runId: string | null;
      status: TaskState | null;
      description: string | null;
      error: string | null;
      background: boolean | null;
    }
  | {
      type: 'taskProgress';
      taskId: string;
      runId: string | null;
      usage: TaskUsage | null;
      lastTool: string | null;
      summary: string | null;
      /** A workflow run's phases, the latest known. */
      workflow: WorkflowProgress | null;
    }
  | {
      type: 'taskEnded';
      taskId: string | null;
      /** The call that launched it (an Agent call's tool use id), when known. */
      toolUseId: string | null;
      status: TaskEndStatus;
      summary: string;
      /** The summary is the agent's own answer, not the CLI's line about its end. */
      report: boolean;
      /** A task of the CLI's own (not shown in activity). */
      ambient: boolean;
      runId: string | null;
      usage: TaskUsage | null;
      /** A workflow run's phases as they stood at its end. */
      workflow: WorkflowProgress | null;
    }
  | { type: 'backgroundTasks'; tasks: LiveTask[]; ambient: number }
  | {
      /** An Agent call's subagent runs on in the background (launched so, or moved). */
      type: 'subagentBackgrounded';
      toolUseId: string;
      taskId: string | null;
    }
  | {
      type: 'toolProgress';
      toolUseId: string;
      toolName: string | null;
      elapsedS: number | null;
      taskId: string | null;
      retry: { attempt: number | null; maxRetries: number | null } | null;
    }
  | { type: 'schedule'; jobs: ScheduledJob[]; reason: string }
  | { type: 'cliState'; state: 'idle' | 'running' | 'requiresAction' }
  | TaskNotice;

/** An unknown end is neither completed nor failed. */
function endStatus(v: unknown): TaskEndStatus {
  return v === 'completed' || v === 'failed' ? v : 'stopped';
}

const KINDS: readonly TaskKind[] = ['shell', 'agent', 'workflow', 'monitor', 'mcp', 'remote', 'other'];

export function taskKindOf(v: unknown): TaskKind {
  return KINDS.find((k) => k === v) ?? 'other';
}

/**
 * Work of an agent's: agents, workflows, MCP tasks, cloud sessions and tasks of an unknown
 * kind. A chat with one of them at work is working; with a command or a watcher alone it is
 * not (a dev server runs on while the chat is done).
 */
export function isAgentWork(kind: TaskKind): boolean {
  return kind !== 'shell' && kind !== 'monitor';
}

const STATES: readonly TaskState[] = ['pending', 'running', 'paused', 'completed', 'failed', 'killed'];

function usageOf(v: unknown): TaskUsage | null {
  const u = obj(v as never);
  if (!u) return null;
  return { tokens: num(u.tokens) ?? 0, toolUses: num(u.toolUses) ?? 0, durationMs: num(u.durationMs) ?? 0 };
}

function agentsOf(v: unknown): WorkflowAgents {
  const a = obj(v as never);
  const n = (x: unknown) => Math.max(0, num(x as never) ?? 0);
  return {
    total: n(a?.total),
    queued: n(a?.queued),
    running: n(a?.running),
    done: n(a?.done),
    failed: n(a?.failed),
    stopped: n(a?.stopped),
    skipped: n(a?.skipped),
  };
}

const AGENT_STATES: readonly WorkflowAgentState[] = [
  'queued',
  'running',
  'done',
  'failed',
  'stopped',
  'skipped',
];

/** The agents a phase names; a row without a number or a state is left out. */
function listedOf(v: unknown): WorkflowAgentRow[] {
  return list(v as never).flatMap((row): WorkflowAgentRow[] => {
    const a = obj(row);
    const index = num(a?.index);
    const state = AGENT_STATES.find((s) => s === a?.state);
    if (!a || index === null || !state) return [];
    return [
      {
        index,
        label: text(a.label).trim(),
        state,
        tokens: num(a.tokens),
        startedAt: num(a.startedAt),
        durationMs: num(a.durationMs),
        error: text(a.error).trim() || null,
      },
    ];
  });
}

/** A workflow run's phases; null when the payload has none. */
export function workflowOf(v: unknown): WorkflowProgress | null {
  const w = obj(v as never);
  if (!w || !Array.isArray(w.phases)) return null;
  const phases = list(w.phases).flatMap((row): WorkflowPhaseProgress[] => {
    const p = obj(row);
    const index = num(p?.index);
    const title = text(p?.title).trim();
    if (!p || index === null || !title) return [];
    return [
      {
        index,
        title,
        child: p.child === true,
        agents: agentsOf(p.agents),
        tokens: num(p.tokens) ?? 0,
        startedAt: num(p.startedAt),
        endedAt: num(p.endedAt),
        listed: listedOf(p.listed),
      },
    ];
  });
  return { phases, agents: agentsOf(w.agents) };
}

const HELD_REASONS = ['schedule', 'watcher', 'background', 'cliBusy'] as const;

export const taskParsers: EventParsers<TaskEvent> = {
  taskStarted: ({ p, base }) => {
    const taskId = str(p.taskId);
    if (!taskId) return null;
    return {
      ...base,
      type: 'taskStarted',
      taskId,
      runId: str(p.runId),
      toolUseId: str(p.toolUseId),
      rootToolUseId: str(p.rootToolUseId) ?? str(p.toolUseId),
      parentTaskId: str(p.parentTaskId),
      depth: num(p.depth) ?? 0,
      kind: taskKindOf(p.kind),
      subagentType: str(p.subagentType),
      workflowName: str(p.workflowName),
      description: text(p.description).trim(),
      prompt: text(p.prompt).trim() || null,
      background: p.background === true,
      ambient: p.ambient === true,
    };
  },
  taskUpdated: ({ p, base }) => {
    const taskId = str(p.taskId);
    if (!taskId) return null;
    return {
      ...base,
      type: 'taskUpdated',
      taskId,
      runId: str(p.runId),
      status: STATES.find((s) => s === p.status) ?? null,
      description: str(p.description),
      error: str(p.error),
      background: typeof p.background === 'boolean' ? p.background : null,
    };
  },
  taskProgress: ({ p, base }) => {
    const taskId = str(p.taskId);
    if (!taskId) return null;
    return {
      ...base,
      type: 'taskProgress',
      taskId,
      runId: str(p.runId),
      usage: usageOf(p.usage),
      lastTool: str(p.lastTool),
      summary: str(p.summary),
      workflow: workflowOf(p.workflow),
    };
  },
  taskEnded: ({ p, base }) => {
    const taskId = str(p.taskId) || null;
    const toolUseId = str(p.toolUseId) || null;
    if (!taskId && !toolUseId) return null;
    return {
      ...base,
      type: 'taskEnded',
      taskId,
      toolUseId,
      status: endStatus(p.status),
      summary: text(p.summary).trim(),
      report: p.report === true,
      ambient: p.ambient === true,
      runId: str(p.runId),
      usage: usageOf(p.usage),
      workflow: workflowOf(p.workflow),
    };
  },
  backgroundTasksChanged: ({ p, base }) => ({
    ...base,
    type: 'backgroundTasks',
    tasks: list(p.tasks).flatMap((t): LiveTask[] => {
      const row = obj(t);
      const taskId = str(row?.taskId);
      if (!row || !taskId) return [];
      return [
        {
          taskId,
          runId: str(row.runId),
          kind: taskKindOf(row.kind ?? (row.taskType === 'local_agent' ? 'agent' : null)),
          description: text(row.description).trim(),
          subagentType: str(row.subagentType),
          parentTaskId: str(row.parentTaskId),
        },
      ];
    }),
    ambient: num(p.ambient) ?? 0,
  }),
  subagentBackgrounded: ({ p, base }) => {
    const toolUseId = str(p.toolUseId);
    if (!toolUseId) return null;
    return { ...base, type: 'subagentBackgrounded', toolUseId, taskId: str(p.taskId) };
  },
  toolProgress: ({ p, base }) => {
    const toolUseId = str(p.toolUseId);
    if (!toolUseId) return null;
    const r = obj(p.retry);
    return {
      ...base,
      type: 'toolProgress',
      toolUseId,
      toolName: str(p.toolName),
      elapsedS: num(p.elapsedS),
      taskId: str(p.taskId),
      retry: r ? { attempt: num(r.attempt), maxRetries: num(r.maxRetries) } : null,
    };
  },
  scheduleChanged: ({ p, base }) => ({
    ...base,
    type: 'schedule',
    reason: text(p.reason),
    jobs: list(p.jobs).flatMap((j): ScheduledJob[] => {
      const row = obj(j);
      const id = str(row?.id);
      if (!row || !id) return [];
      return [
        {
          id,
          source: row.source === 'cron' ? 'cron' : 'wakeup',
          toolUseId: str(row.toolUseId),
          humanSchedule: str(row.humanSchedule),
          recurring: row.recurring === true,
          nextFireAt: num(row.nextFireAt),
          expiresAt: num(row.expiresAt),
        },
      ];
    }),
  }),
  sessionStateChanged: ({ p, base }) => {
    const state =
      p.state === 'idle' || p.state === 'running' || p.state === 'requiresAction' ? p.state : null;
    return state ? { ...base, type: 'cliState', state } : null;
  },
  // The idle ceiling's time passed but background work holds the chat (once per hold).
  idleCeilingHeld: ({ p, base }) => {
    const reason = HELD_REASONS.find((r) => list(p.reasons).includes(r)) ?? 'cliBusy';
    return {
      ...base,
      type: 'notice',
      message: i18n.t(`activity.held.${reason}`),
      level: 'info',
      source: 'monolith',
      key: null,
      code: 'idleCeilingHeld',
    };
  },
  // This idle chat was closed to make room for another chat of its account.
  chatEvicted: ({ p, base }) => {
    const chat = text(p.forTitle).trim();
    return {
      ...base,
      type: 'notice',
      message: chat ? i18n.t('activity.evicted', { chat }) : i18n.t('activity.evicted.untitled'),
      level: 'notice',
      source: 'monolith',
      key: null,
      code: 'chatEvicted',
    };
  },
};
