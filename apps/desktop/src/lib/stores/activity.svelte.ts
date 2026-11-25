// What a chat's CLI is doing besides the conversation, a sub-store of the session store
// (W2-00b): API retries shown on the Working row, the runtime's warning codes of this run,
// its background work (docs/design/activity.md), and what the conversation's live region
// announces (CU-22: a finished turn, a card that asks; live events only, never a replay).
//
// Background work (W2-10, on W2-13's minimum): every task the chat's CLI reported (by task
// id: shells, agents, workflows, monitors, with their run, parent, usage and end), the CLI's
// live set (counts come from it, never from start and end pairs, brief §8.5), the pending
// wakeups and crons, the CLI's own session state and the last "held open" note. Events
// only update what is shown. The controls run only on the user's click: Stop on a task,
// and the confirm that Esc and Stop open while background work runs, which writes nothing
// until "Stop all" (orchestration P0 gap 3; L4).
//
// W3-01a: the Activity view reads this store (lib/activity/model.ts). With
// `perTaskStopAffordance` on, Esc's interrupt spares the background tasks; the note "N
// background tasks keep running · Stop all" follows it instead of W2-10's confirm. "Stop
// all" (the note's, the Activity tab's) confirms with the list, then stops each task.
//
// W3-01c: "Ask to cancel" on a scheduled row fills the composer with a message for Claude
// (no control request cancels a cron or a wakeup); it sends nothing. `checklistOpen` is the
// activity line's checklist chip, expanded or not (a view state).
//
// W3-01b: selectors only. `backgroundOf` is one chat's count (its sidebar row, its chat tab,
// its project's sum) and `appWide` every chat's (the title bar's popover, W3-11's status
// bar), both from the same live set and jobs as the activity line (lib/activity/aggregates.ts).
//
// AI-1: what an agent was asked, its model, its answer, why it failed and whether it waits out
// an API error are kept with its task, and what its responses used per call (`agentUsage`,
// stored, so a reload keeps the tokens of a running agent). `agentsRunning` is the work that
// makes a chat not finished: agents, not a dev server.

import { SvelteMap } from 'svelte/reactivity';
import {
  isAgentWork,
  type ChatEvent,
  type LiveTask,
  type ScheduledJob,
  type TaskEndStatus,
  type TaskKind,
  type TaskUsage,
} from '$lib/chat/events';
import type { CommandError, Result, SessionId, TaskOutputView } from '$lib/runtime/types';
import {
  NO_APP_BACKGROUND,
  appBackground,
  chatBackground,
  type AppBackground,
  type Background,
} from '$lib/activity/aggregates';
import { stopConfirms } from '$lib/activity/model';
import { cancelMessage, jobCall, withCancelMessage } from '$lib/activity/schedule';
import { agentFacts } from '$lib/chat/cards';
import { formatClock } from '$lib/chat/format';
import { agentResponse, type AgentUsage } from '$lib/usage/tokens';
import type { SessionPart, SessionsContext } from './sessionParts';
import type { LiveSession } from './sessions.svelte';

/**
 * `initialize.perTaskStopAffordance` (the runtime's `PER_TASK_STOP_AFFORDANCE`, L4): on
 * since W3-01a's visible Stop, so an interrupt spares background agents and workflows. The
 * chat follows what its process's `processStarted` says; this is the value until it did.
 */
export const PER_TASK_STOP_AFFORDANCE = true;

/** How long a Stop waits for its task's end before the row stops saying "Stopping…". */
export const STOP_CONFIRM_MS = 10_000;

/** One task of a chat's CLI. */
export interface BackgroundTask {
  taskId: string;
  /** The call that launched it first (an Agent call's tool use id: the block's key). */
  toolUseId: string | null;
  kind: TaskKind;
  /** The CLI's description of it, cleaned ('' when it sent none). */
  title: string;
  /** An agent's type ("Explore") and a workflow's name, when the CLI named them. */
  subagentType: string | null;
  workflowName: string | null;
  /** What it was asked (cut at 2000 bytes; the call's input has all of it), when the CLI said. */
  prompt: string | null;
  /** An agent's model: its launch's, then the one its responses name. */
  model: string | null;
  runId: string | null;
  parentTaskId: string | null;
  depth: number;
  /** It runs in the background (not the turn's own call). */
  background: boolean;
  /** The CLI's own housekeeping or a watcher: not counted, not listed. */
  ambient: boolean;
  /**
   * `running` until its task ends, then how it ended; `ended` when the CLI's live set no longer
   * lists it and no end of it came (`stopped` is said only by a task's end, V1 F10).
   */
  status: 'running' | TaskEndStatus | 'ended';
  /** The task's summary from its end (a line while it runs, when the CLI sends one). */
  summary: string | null;
  /** The summary is the agent's own answer (Markdown), not the CLI's line about its end. */
  report: boolean;
  /** Why it failed, when the CLI said. */
  error: string | null;
  /** It waits out an API error (an attempt of how many), until it goes on. */
  retry: { attempt: number | null; maxRetries: number | null } | null;
  /** What the CLI counted: its last progress (which a reload loses), then its end's count. */
  usage: TaskUsage | null;
  /** The count is its end's (an end may carry none). */
  final: boolean;
  lastTool: string | null;
  startedAt: number;
  endedAt: number | null;
}

/** What a Stop stands for: the turn's interrupt, the process Stop, ending a process that
 * finishes background work (the `backgroundWork` refusal), or "Stop all" of the background
 * tasks (W3-01a: the Activity tab's, and the note's after an interrupt). */
export type StopAction = 'interrupt' | 'stop' | 'end' | 'tasks';

/** The open confirm of Esc or Stop (it lists what ends; nothing is written meanwhile). */
export interface StopConfirm {
  action: StopAction;
  /** Where it shows: above the composer, or in the Activity tab (its "Stop all"). */
  place: 'chat' | 'panel';
  tasks: BackgroundTask[];
  /** Pending wakeups and crons (they end with the process). */
  jobs: ScheduledJob[];
  /** Ambient watchers that end with the process. */
  watchers: number;
  busy: boolean;
}

/** A task's output expander (W3-01a): the last read, or why it failed. */
export interface TaskOutputState {
  view: TaskOutputView | null;
  error: CommandError | null;
  loading: boolean;
  /** When it was read last, and whether the task had ended then (no newer output comes). */
  at: number;
  final: boolean;
}

/** What the chat's polite live region says (CU-22); `n` makes a repeat a new message. */
export interface Announcement {
  n: number;
  kind: 'finished' | 'card';
  /** The tool a card asks about (its title). */
  tool: string;
}

/** One chat's activity (`session.parts.activity`). */
export class SessionActivity {
  /** The latest live announcement, or null. */
  announcement = $state.raw<Announcement | null>(null);
  /** The CLI retries an API call (attempt, of how many, when): shown on the activity line. */
  retrying = $state.raw<{ attempt: number | null; maxRetries: number | null; at?: number | null } | null>(
    null,
  );
  /** Runtime warning codes of this run. */
  warnings = $state.raw<string[]>([]);
  /** Tasks by task id (a new map on every change). */
  // A read-only map replaced as a whole, not mutated in place.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  tasks = $state.raw<ReadonlyMap<string, BackgroundTask>>(new Map());
  /** The CLI's live set: the listed task ids and how many ambient tasks it has. */
  live = $state.raw<{ ids: readonly string[]; ambient: number }>({ ids: [], ambient: 0 });
  /** The live set's rows (their kinds give the counts, brief §8.5). */
  liveTasks = $state.raw<readonly LiveTask[]>([]);
  /** What the responses inside a call used, by the call; a task's are under its `toolUseId`. */
  readonly agentUsage = new SvelteMap<string, AgentUsage>();
  /** The process declared `perTaskStopAffordance`: an interrupt spares the background tasks. */
  perTaskStop = $state(PER_TASK_STOP_AFFORDANCE);
  /**
   * An interrupt left background tasks running (W3-01a): the note "N background tasks keep
   * running · Stop all" shows until they end, the user dismisses it or sends again.
   */
  kept = $state.raw<{ ts: number } | null>(null);
  /** "Show in chat" asked for this row (`n` makes a repeat a new request). */
  reveal = $state.raw<{ key: string; n: number } | null>(null);
  /** Tasks whose output the user opened (they stay open while the row moves to Finished). */
  outputOpen = $state.raw<readonly string[]>([]);
  /** The last output read per task. */
  // A read-only map replaced as a whole, not mutated in place.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  outputs = $state.raw<ReadonlyMap<string, TaskOutputState>>(new Map());
  /** Pending wakeups and crons. */
  schedule = $state.raw<readonly ScheduledJob[]>([]);
  /** The CLI's own session state (`session_state_changed`), when it reported one. */
  cliState = $state<'idle' | 'running' | 'requiresAction' | null>(null);
  /** The last note that background work holds the chat open past its idle time. */
  held = $state.raw<{ message: string; ts: number } | null>(null);
  /** The open Esc or Stop confirm. */
  confirm = $state.raw<StopConfirm | null>(null);
  /**
   * Task ids whose Stop was clicked and whose end has not come ("Stopping…"). The CLI answers
   * `stop_task` with `{}` for anything (V1 F10): only the task's end says that it stopped.
   */
  stopping = $state.raw<readonly string[]>([]);
  /** The Activity row whose Stop asks first (an agent's or workflow's), or null. */
  rowConfirm = $state<string | null>(null);
  /** Why the last task Stop failed. */
  stopError = $state.raw<CommandError | null>(null);
  /** The activity line's checklist chip is expanded (W3-01c; a view state). */
  checklistOpen = $state(false);
  /**
   * The running process started with Claude's task tools (`processStarted.checklist`); null
   * before a process said, or after it ended.
   */
  taskTools = $state<boolean | null>(null);

  /** The background tasks that still run (W2-13's list; ambient ones included). */
  get running(): BackgroundTask[] {
    return [...this.tasks.values()].filter((t) => t.status === 'running');
  }

  /** What a Stop would end besides the turn: the running background tasks, not ambient. */
  get backgroundRunning(): BackgroundTask[] {
    return this.running.filter((t) => t.background && !t.ambient);
  }

  /** The running tasks a Stop can name (not ambient), foreground ones included. */
  get stoppable(): BackgroundTask[] {
    return this.running.filter((t) => !t.ambient);
  }

  /** Changes one task (a new map, so views follow). */
  put(task: BackgroundTask): void {
    // A copy published as state, not state itself.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const next = new Map(this.tasks);
    next.set(task.taskId, task);
    this.tasks = next;
  }

  /** What a task's agent used, by its responses (its call's). */
  usageOf(task: Pick<BackgroundTask, 'toolUseId'>): AgentUsage | undefined {
    return task.toolUseId ? this.agentUsage.get(task.toolUseId) : undefined;
  }

  /** The task a background subagent block shows (by its task id or its Agent call). */
  taskOf(taskId: string | null, toolUseId: string | null = null): BackgroundTask | undefined {
    return (
      (taskId ? this.tasks.get(taskId) : undefined) ??
      (toolUseId ? [...this.tasks.values()].find((t) => t.toolUseId === toolUseId) : undefined)
    );
  }
}

const newTask = (taskId: string, ts: number, over: Partial<BackgroundTask>): BackgroundTask => ({
  taskId,
  toolUseId: null,
  kind: 'other',
  title: '',
  subagentType: null,
  workflowName: null,
  prompt: null,
  model: null,
  runId: null,
  parentTaskId: null,
  depth: 0,
  background: true,
  ambient: false,
  status: 'running',
  summary: null,
  report: false,
  error: null,
  retry: null,
  usage: null,
  final: false,
  lastTool: null,
  startedAt: ts,
  endedAt: null,
  ...over,
});

export class ActivityStore implements SessionPart {
  readonly #ctx: SessionsContext | null;

  constructor(ctx: SessionsContext | null = null) {
    this.#ctx = ctx;
  }

  // -------------------------------------------------------------------------------------
  // Selectors (W3-01b): reads only

  /**
   * One chat's background work: the CLI's live set and its pending jobs (brief §8.5). A chat
   * whose events this run never attached has none to show (every process of this run was
   * started or resumed from an attached chat).
   */
  backgroundOf(id: SessionId): Background {
    return chatBackground(this.#ctx?.live.get(id)?.parts.activity);
  }

  /**
   * How much of an agent's work runs in a chat (agents, workflows, MCP tasks, cloud sessions,
   * tasks of an unknown kind), from the CLI's live set: a chat with any is not finished. A
   * command or a watcher does not count (a dev server runs on while the chat is done).
   */
  agentsRunning(id: SessionId): number {
    const live = this.#ctx?.live.get(id)?.parts.activity.liveTasks ?? [];
    return live.filter((t) => isAgentWork(t.kind)).length;
  }

  /** Every chat with background work and the app-wide sum (title bar; W3-11's status bar). */
  get appWide(): AppBackground {
    const live = this.#ctx?.live;
    if (!live) return NO_APP_BACKGROUND;
    return appBackground([...live].map(([id, session]) => [id, session.parts.activity] as const));
  }

  onEvent(session: LiveSession, event: ChatEvent): void {
    const activity = session.parts.activity;
    // Live news only: a replay rebuilds the view, it is not news (CU-22).
    if (!session.replaying && (event.type === 'turnCompleted' || event.type === 'cardOpened'))
      activity.announcement = {
        n: (activity.announcement?.n ?? 0) + 1,
        kind: event.type === 'turnCompleted' ? 'finished' : 'card',
        tool: event.type === 'cardOpened' ? event.request.title : '',
      };
    switch (event.type) {
      case 'processStarted':
        activity.perTaskStop = event.perTaskStop ?? PER_TASK_STOP_AFFORDANCE;
        activity.taskTools = event.checklist ?? null;
        break;
      case 'userPrompt':
        activity.kept = null;
        break;
      case 'status':
        if (event.state !== 'working') session.retrying = null;
        break;
      case 'apiRetry':
        session.retrying = {
          attempt: event.attempt,
          maxRetries: event.maxRetries,
          // When the next attempt goes out, if the CLI said ("Retrying 2/10 in 8s").
          ...(event.retryDelayMs !== null ? { at: event.ts + event.retryDelayMs } : {}),
        };
        break;
      case 'text':
      case 'textDelta':
        session.retrying = null;
        break;
      case 'warning':
        if (!session.warnings.includes(event.code)) session.warnings = [...session.warnings, event.code];
        break;
      case 'toolFinished': {
        // A launch without a task id is keyed by its call (a task's end names the call too).
        const taskId = event.background?.taskId ?? (event.background ? event.toolUseId : null);
        if (!taskId) break;
        const known = activity.tasks.get(taskId);
        // The launch names the model it starts on (its responses name the one that answered).
        const model = known?.model ?? agentFacts(event.result.structured)?.model ?? null;
        activity.put(
          known
            ? { ...known, background: true, toolUseId: known.toolUseId ?? event.toolUseId, model }
            : newTask(taskId, event.ts, { toolUseId: event.toolUseId, kind: 'agent', model }),
        );
        break;
      }
      case 'agentUsage': {
        const task = activity.taskOf(event.agentId, event.toolUseId);
        // A resumed agent answers under the call that resumed it; its usage goes on in its own.
        const call = task?.toolUseId ?? event.toolUseId;
        activity.agentUsage.set(
          call,
          agentResponse(activity.agentUsage.get(call), event.messageId, event.model, event.usage),
        );
        if (task?.kind === 'agent' && event.model && task.model !== event.model)
          activity.put({ ...task, model: event.model });
        break;
      }
      case 'taskStarted': {
        const known = activity.tasks.get(event.taskId);
        activity.put({
          ...(known ?? newTask(event.taskId, event.ts, {})),
          toolUseId: known?.toolUseId ?? event.rootToolUseId,
          kind: event.kind,
          title: event.description || known?.title || '',
          subagentType: event.subagentType ?? known?.subagentType ?? null,
          workflowName: event.workflowName ?? known?.workflowName ?? null,
          prompt: event.prompt ?? known?.prompt ?? null,
          model:
            known?.model ??
            (event.rootToolUseId ? activity.agentUsage.get(event.rootToolUseId)?.model : null) ??
            null,
          runId: event.runId,
          parentTaskId: event.parentTaskId,
          depth: event.depth,
          background: event.background || (known?.background ?? false),
          ambient: event.ambient,
          status: 'running',
          // A task that runs again (resumed) has not ended: what its last end said is past.
          summary: null,
          report: false,
          error: null,
          retry: null,
          final: false,
          endedAt: null,
        });
        break;
      }
      case 'subagentBackgrounded': {
        const known = activity.taskOf(event.taskId, event.toolUseId);
        if (known) activity.put({ ...known, background: true });
        else if (event.taskId)
          activity.put(newTask(event.taskId, event.ts, { toolUseId: event.toolUseId, kind: 'agent' }));
        break;
      }
      case 'taskUpdated': {
        const known = activity.tasks.get(event.taskId);
        if (!known) break;
        activity.put({
          ...known,
          title: event.description ?? known.title,
          background: event.background ?? known.background,
          error: event.error ?? known.error,
        });
        break;
      }
      case 'taskProgress': {
        const known = activity.tasks.get(event.taskId);
        if (!known || known.status !== 'running') break;
        activity.put({
          ...known,
          usage: event.usage ?? known.usage,
          lastTool: event.lastTool ?? known.lastTool,
          summary: event.summary ?? known.summary,
          retry: null,
        });
        break;
      }
      case 'toolProgress': {
        // A heartbeat of a task's call: with a retry its agent waits one out, without one it
        // goes on.
        const known = event.taskId ? activity.tasks.get(event.taskId) : undefined;
        if (known?.status === 'running' && (event.retry !== null || known.retry !== null))
          activity.put({ ...known, retry: event.retry });
        break;
      }
      case 'taskEnded': {
        const known = activity.taskOf(event.taskId, event.toolUseId);
        // Only the tasks this chat knows of (a task of an earlier run is started again).
        if (!known) break;
        activity.put({
          ...known,
          status: event.status,
          summary: event.summary || null,
          report: event.report && event.summary !== '',
          retry: null,
          usage: event.usage ?? known.usage,
          final: known.final || event.usage !== null,
          endedAt: event.ts,
        });
        activity.stopping = activity.stopping.filter((t) => t !== known.taskId);
        break;
      }
      case 'backgroundTasks': {
        const ids = event.tasks.map((t) => t.taskId);
        activity.live = { ids, ambient: event.ambient };
        activity.liveTasks = event.tasks;
        // A background task the set no longer lists has ended (its end may be lost); one whose
        // Stop was clicked waits for its end (or for STOP_CONFIRM_MS).
        for (const t of activity.running)
          if (t.background && !t.ambient && !ids.includes(t.taskId) && !activity.stopping.includes(t.taskId))
            activity.put({ ...t, status: 'ended', retry: null, endedAt: event.ts });
        break;
      }
      case 'schedule':
        activity.schedule = event.jobs;
        break;
      case 'cliState':
        activity.cliState = event.state;
        break;
      case 'notice':
        if (event.code === 'idleCeilingHeld') activity.held = { message: event.message, ts: event.ts };
        break;
      case 'processExited':
        this.#endAll(session, event.ts);
        break;
      case 'replayDone':
        if (!event.running) this.#endAll(session, event.ts);
        break;
      default:
        break;
    }
  }

  /** The process ended: nothing it ran runs on, nothing it scheduled fires. */
  #endAll(session: LiveSession, ts: number): void {
    const activity = session.parts.activity;
    activity.live = { ids: [], ambient: 0 };
    activity.liveTasks = [];
    activity.kept = null;
    activity.schedule = [];
    activity.cliState = null;
    activity.confirm = null;
    activity.stopping = [];
    if (activity.running.length === 0) return;
    // A copy published as state, not state itself.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const next = new Map(activity.tasks);
    for (const task of activity.running)
      next.set(task.taskId, { ...task, status: 'stopped', retry: null, endedAt: ts });
    activity.tasks = next;
  }

  // -------------------------------------------------------------------------------------
  // Controls: each is the user's click

  /**
   * What `action` would end besides the turn, when that needs the user's confirm first
   * (Esc, Stop): the running background tasks, and for the process Stop also the pending
   * jobs and watchers. Null when nothing would end (or the interrupt spares them).
   */
  confirmFor(session: LiveSession, action: StopAction): StopConfirm | null {
    const activity = session.parts.activity;
    const tasks = activity.backgroundRunning;
    const place = 'chat';
    if (action === 'interrupt') {
      // With `perTaskStopAffordance` the interrupt spares them: nothing to confirm (L4).
      if (activity.perTaskStop || tasks.length === 0) return null;
      return { action, place, tasks, jobs: [], watchers: 0, busy: false };
    }
    if (action === 'tasks')
      return tasks.length === 0 ? null : { action, place, tasks, jobs: [], watchers: 0, busy: false };
    const jobs = [...activity.schedule];
    const watchers = activity.live.ambient;
    if (action === 'stop' && tasks.length === 0 && jobs.length === 0 && watchers === 0) return null;
    return { action, place, tasks, jobs, watchers, busy: false };
  }

  /**
   * "Stop all" of the background tasks (the Activity tab's, the note's): the confirm that
   * lists them, where it was clicked. False when nothing runs that it could stop.
   */
  askStopAll(session: LiveSession, place: StopConfirm['place']): boolean {
    const confirm = this.confirmFor(session, 'tasks');
    if (!confirm) return false;
    session.parts.activity.confirm = { ...confirm, place };
    return true;
  }

  /** The interrupt went out: background tasks it spared get the "keep running" note. */
  afterInterrupt(session: LiveSession): void {
    const activity = session.parts.activity;
    if (activity.perTaskStop && activity.backgroundRunning.length > 0) activity.kept = { ts: Date.now() };
  }

  /** The note's ×: it goes, the tasks run on. */
  dismissKept(session: LiveSession): void {
    session.parts.activity.kept = null;
  }

  /** "Show in chat" on a row: the chat scrolls to the call's row (a view change only). */
  reveal(session: LiveSession, key: string): void {
    const activity = session.parts.activity;
    activity.reveal = { key, n: (activity.reveal?.n ?? 0) + 1 };
  }

  /**
   * Stop on a task's Activity row (W3-01a): an agent's or workflow's asks on the row first
   * (`asked`; nothing is written), its "Stop" there is `confirmed`; a shell's or watcher's
   * goes out at once (`sent`: the row says "Stopping…" until the task's end).
   * `session_stop_task` only on that click.
   */
  async stopFromRow(
    session: LiveSession,
    taskId: string,
    confirmed = false,
  ): Promise<'asked' | 'sent' | 'refused'> {
    const activity = session.parts.activity;
    const task = activity.tasks.get(taskId);
    if (!task || task.status !== 'running') return 'refused';
    if (stopConfirms(task.kind) && !(confirmed && activity.rowConfirm === taskId)) {
      activity.rowConfirm = taskId;
      return 'asked';
    }
    activity.rowConfirm = null;
    return (await this.stopTask(session, taskId)) ? 'sent' : 'refused';
  }

  /** Cancel on a row's question: nothing is written. */
  cancelRowStop(session: LiveSession): void {
    session.parts.activity.rowConfirm = null;
  }

  /**
   * Stop on one task (a background agent's block): `session_stop_task` on the click. The
   * CLI's answer says nothing (`{}` for anything): "Stopping…" until the task's end.
   */
  async stopTask(session: LiveSession, taskId: string): Promise<boolean> {
    const ctx = this.#ctx;
    const activity = session.parts.activity;
    if (!ctx || activity.stopping.includes(taskId)) return false;
    activity.stopping = [...activity.stopping, taskId];
    activity.stopError = null;
    const result = await ctx.rt().sessions.stopTask(session.id, taskId);
    if (result.status === 'error') {
      activity.stopping = activity.stopping.filter((t) => t !== taskId);
      activity.stopError = result.error;
      return false;
    }
    setTimeout(() => this.#stopUnconfirmed(session, taskId), STOP_CONFIRM_MS);
    return true;
  }

  /** No end of a task came after its Stop: the live set says whether it still runs. */
  #stopUnconfirmed(session: LiveSession, taskId: string): void {
    const activity = session.parts.activity;
    if (!activity.stopping.includes(taskId)) return;
    activity.stopping = activity.stopping.filter((t) => t !== taskId);
    const task = activity.tasks.get(taskId);
    if (!task || task.status !== 'running') return;
    if (task.background && !activity.live.ids.includes(taskId))
      activity.put({ ...task, status: 'ended', retry: null, endedAt: Date.now() });
    else
      activity.stopError = {
        kind: 'refused',
        code: 'stopUnconfirmed',
        message: 'Claude Code has not confirmed that the task stopped.',
      };
  }

  /**
   * "Stop all" in the confirm: each listed task's Stop, then the Stop it stood for, on the
   * same click. A task that ended meanwhile refuses its Stop; that is fine.
   */
  async confirmStop(
    session: LiveSession,
    finish: (action: StopAction) => Promise<boolean>,
  ): Promise<boolean> {
    const ctx = this.#ctx;
    const activity = session.parts.activity;
    const confirm = activity.confirm;
    if (!ctx || !confirm || confirm.busy) return false;
    activity.confirm = { ...confirm, busy: true };
    try {
      if (confirm.action === 'tasks') {
        // Each listed task's own Stop; a task that ended meanwhile refuses, which is fine.
        let stopped = false;
        for (const task of confirm.tasks) if (await this.stopTask(session, task.taskId)) stopped = true;
        activity.kept = null;
        return stopped;
      }
      if (confirm.action === 'interrupt')
        for (const task of confirm.tasks) await this.stopTask(session, task.taskId);
      return await finish(confirm.action);
    } finally {
      activity.confirm = null;
    }
  }

  /** Cancel in the confirm: nothing is written. */
  cancelStop(session: LiveSession): void {
    session.parts.activity.confirm = null;
  }

  /** A shell's or monitor's output (W3-01a's expander): the click, or a visible refresh. */
  taskOutput(id: SessionId, taskId: string, visible: boolean) {
    return this.#rt('taskOutput', (rt) => rt.sessions.taskOutput(id, taskId, visible));
  }

  /**
   * "Output" on a shell's or watcher's row (the user's click): the expander opens and the
   * output is read once for the click (`visible: false`; the passive tail where it can be).
   */
  async openOutput(session: LiveSession, taskId: string): Promise<void> {
    const activity = session.parts.activity;
    if (!activity.outputOpen.includes(taskId)) activity.outputOpen = [...activity.outputOpen, taskId];
    await this.#readOutput(session, taskId, false);
  }

  /** "Hide output": the expander closes; nothing is read for it any more. */
  closeOutput(session: LiveSession, taskId: string): void {
    const activity = session.parts.activity;
    activity.outputOpen = activity.outputOpen.filter((t) => t !== taskId);
  }

  /**
   * The refresh of an output expander the user opened, while it shows (ADR 0009's
   * `ViewOpen` grant, `visible: true`; the runtime keeps the rate). Not while it is closed.
   */
  async refreshOutput(session: LiveSession, taskId: string): Promise<void> {
    if (!session.parts.activity.outputOpen.includes(taskId)) return;
    await this.#readOutput(session, taskId, true);
  }

  async #readOutput(session: LiveSession, taskId: string, visible: boolean): Promise<void> {
    const activity = session.parts.activity;
    const set = (patch: Partial<TaskOutputState>) => {
      const known = activity.outputs.get(taskId) ?? {
        view: null,
        error: null,
        loading: false,
        at: 0,
        final: false,
      };
      // A copy published as state, not state itself.
      // eslint-disable-next-line svelte/prefer-svelte-reactivity
      const next = new Map(activity.outputs);
      next.set(taskId, { ...known, ...patch });
      activity.outputs = next;
    };
    set({ loading: true, at: Date.now(), final: activity.tasks.get(taskId)?.status !== 'running' });
    const result = await this.taskOutput(session.id, taskId, visible);
    if (result.status === 'ok') set({ view: result.data, error: null, loading: false });
    // Asked again too soon: the last read stays.
    else if (result.error.code === 'tooSoon') set({ loading: false });
    else set({ error: result.error, loading: false });
  }

  /**
   * "Ask to cancel" on a scheduled row (W3-01c): the composer gets a message that asks
   * Claude to cancel the job, after what the user already typed. Nothing is sent and
   * nothing is written to the CLI: the user reads it and sends it, or not (C4). Returns the
   * message.
   */
  askToCancel(session: LiveSession, job: ScheduledJob): string {
    const message = cancelMessage(
      job,
      jobCall(job, (key) => session.timeline.get(key)),
      formatClock,
    );
    session.draft = withCancelMessage(session.draft, message);
    session.refusal = null;
    return message;
  }

  /** Run in background (Ctrl+B parity) on the click. */
  background(id: SessionId, toolUseId: string | null) {
    return this.#rt('background', (rt) => rt.sessions.background(id, toolUseId));
  }

  /**
   * "Run in background" on a running foreground call (the user's click). A refusal shows
   * as the chat's action error ("That did not work: …").
   */
  async moveToBackground(session: LiveSession, toolUseId: string): Promise<boolean> {
    session.actionError = null;
    const result = await this.background(session.id, toolUseId);
    if (result.status === 'error') {
      session.actionError = result.error;
      return false;
    }
    return true;
  }

  /** Take back a queued message on the click (W3-08's control). */
  cancelQueued(id: SessionId, itemId: string) {
    return this.#rt('cancelQueued', (rt) => rt.sessions.cancelQueued(id, itemId));
  }

  #rt<T>(
    what: string,
    run: (rt: ReturnType<SessionsContext['rt']>) => Promise<Result<T>>,
  ): Promise<Result<T>> {
    const ctx = this.#ctx;
    if (!ctx)
      return Promise.resolve({ status: 'error', error: { kind: 'unavailable', code: null, message: what } });
    return run(ctx.rt());
  }
}
