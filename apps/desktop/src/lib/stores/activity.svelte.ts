// What a chat's CLI is doing besides the conversation, a sub-store of the session store
// (W2-00b): API retries shown on the Working row, the runtime's warning codes of this run,
// its background work (docs/design/activity.md), and what the conversation's live region
// announces (CU-22: a finished turn, a card that asks; live events only, never a replay).
//
// Background work (W2-10): every task the chat's CLI reported (by task id: shells, agents,
// workflows, monitors, with their run, parent, usage and end), the CLI's live set (what runs
// comes from it, never from start and end pairs, brief §8.5), the pending wakeups and crons,
// the CLI's own session state and the last "held open" note. What an agent was asked, its
// model, its answer, why it failed and whether it waits out an API error are kept with its
// task, and what its responses used per call (`agentUsage`, stored, so a reload keeps the
// tokens of a running agent). `agentsRunning` is the work that makes a chat not finished:
// agents, not a dev server. Events only update what is shown.
//
// The Agents panel (docs/design/redesign/agents-inbox.md 2.1, 2.2; lib/agents/model.ts) reads
// it. Its controls run only on the user's click: Stop on a task, "Stop all" of the panel after
// its dialog (`stopMany`, each task its own Stop), the output of a command while its view shows,
// and "Cancel this schedule", which sends Claude a message as the user's own (no control request
// cancels a cron or a wakeup). The confirm that the composer's Stop and the chat menu's Stop open
// while background work runs writes nothing until "Stop all" (orchestration P0 gap 3; L4).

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
import { cancelMessage, jobCall } from '$lib/activity/schedule';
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

/**
 * How long "Cancel this schedule" reads "Asked to cancel" while the job is still pending; then a
 * click asks again.
 */
export const CANCEL_ASKED_MS = 60_000;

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

/** What a Stop that asks first stands for: the turn's interrupt, or the process Stop. */
export type StopAction = 'interrupt' | 'stop';

/** The open question of a Stop (it lists what ends; nothing is written meanwhile). */
export interface StopConfirm {
  action: StopAction;
  tasks: BackgroundTask[];
  /** Pending wakeups and crons (they end with the process). */
  jobs: ScheduledJob[];
  /** Ambient watchers that end with the process. */
  watchers: number;
  busy: boolean;
}

/** What `stopMany` came to: Stops that went out, and those refused with the first reason. */
export interface StopResult {
  sent: number;
  failed: number;
  error: CommandError | null;
}

/** A command's output in its view: the last read, or why it failed. */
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
  /** The open question of a Stop. */
  confirm = $state.raw<StopConfirm | null>(null);
  /**
   * Task ids whose Stop was clicked and whose end has not come ("Stopping…"). The CLI answers
   * `stop_task` with `{}` for anything (V1 F10): only the task's end says that it stopped.
   */
  stopping = $state.raw<readonly string[]>([]);
  /** Why a task's last Stop did not take, by task id, until its next Stop. */
  // A read-only map replaced as a whole, not mutated in place.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  stopErrors = $state.raw<ReadonlyMap<string, CommandError>>(new Map());
  /**
   * Jobs the user asked Claude to cancel, by job id, with when: until the job is gone, or for
   * CANCEL_ASKED_MS.
   */
  // A read-only map replaced as a whole, not mutated in place.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  askedToCancel = $state.raw<ReadonlyMap<string, number>>(new Map());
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

/** A read-only map published as state: replaced as a whole, never changed in place. */
function published<K, V>(entries: Iterable<readonly [K, V]> = []): ReadonlyMap<K, V> {
  return new Map(entries);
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
  // Selectors: reads only

  /**
   * How much of an agent's work runs in a chat (agents, workflows, MCP tasks, cloud sessions,
   * tasks of an unknown kind), from the CLI's live set: a chat with any is not finished. A
   * command or a watcher does not count (a dev server runs on while the chat is done).
   */
  agentsRunning(id: SessionId): number {
    const live = this.#ctx?.live.get(id)?.parts.activity.liveTasks ?? [];
    return live.filter((t) => isAgentWork(t.kind)).length;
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
      case 'schedule': {
        activity.schedule = event.jobs;
        // A job that is gone was cancelled, or fired for the last time: nothing waits for it.
        const asked = [...activity.askedToCancel].filter(([id]) => event.jobs.some((j) => j.id === id));
        if (asked.length !== activity.askedToCancel.size) activity.askedToCancel = published(asked);
        break;
      }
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
    activity.schedule = [];
    activity.cliState = null;
    activity.confirm = null;
    activity.stopping = [];
    activity.stopErrors = published();
    activity.askedToCancel = published();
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
   * What `action` would end besides the turn, when that needs the user's answer first: the
   * running background tasks, and for the process Stop also the pending jobs and watchers.
   * Null when nothing would end (or the interrupt spares them).
   */
  confirmFor(session: LiveSession, action: StopAction): StopConfirm | null {
    const activity = session.parts.activity;
    const tasks = activity.backgroundRunning;
    if (action === 'interrupt') {
      // With `perTaskStopAffordance` the interrupt spares them: nothing to confirm (L4).
      if (activity.perTaskStop || tasks.length === 0) return null;
      return { action, tasks, jobs: [], watchers: 0, busy: false };
    }
    const jobs = [...activity.schedule];
    const watchers = activity.live.ambient;
    if (tasks.length === 0 && jobs.length === 0 && watchers === 0) return null;
    return { action, tasks, jobs, watchers, busy: false };
  }

  /**
   * Stop on one task (an agent's, a command's view, or each of "Stop all"): `session_stop_task`
   * on the click. The CLI's answer says nothing (`{}` for anything): "Stopping…" until the task's
   * end, or for STOP_CONFIRM_MS. A task the CLI does not know any more counts as stopped.
   */
  async stopTask(session: LiveSession, taskId: string): Promise<boolean> {
    return (await this.#stop(session, taskId)) !== 'failed';
  }

  /**
   * Stops of several tasks on one click ("Stop all"), one after another in the order given
   * (children before their parents). Nothing else is stopped: a schedule, or the chat's own turn.
   */
  async stopMany(session: LiveSession, taskIds: readonly string[]): Promise<StopResult> {
    const out: StopResult = { sent: 0, failed: 0, error: null };
    for (const taskId of taskIds) {
      const result = await this.#stop(session, taskId);
      if (result === 'failed') {
        out.failed += 1;
        out.error ??= session.parts.activity.stopErrors.get(taskId) ?? null;
      } else out.sent += 1;
    }
    return out;
  }

  async #stop(session: LiveSession, taskId: string): Promise<'sent' | 'gone' | 'failed'> {
    const ctx = this.#ctx;
    const activity = session.parts.activity;
    // Its Stop went out already and waits for the task's end.
    if (activity.stopping.includes(taskId)) return 'sent';
    if (!ctx) return 'failed';
    activity.stopping = [...activity.stopping, taskId];
    this.#stopError(activity, taskId, null);
    const result = await ctx.rt().sessions.stopTask(session.id, taskId);
    if (result.status === 'error') {
      activity.stopping = activity.stopping.filter((t) => t !== taskId);
      if (result.error.code === 'unknownTask') return 'gone';
      this.#stopError(activity, taskId, result.error);
      return 'failed';
    }
    setTimeout(() => this.#stopUnconfirmed(session, taskId), STOP_CONFIRM_MS);
    return 'sent';
  }

  #stopError(activity: SessionActivity, taskId: string, error: CommandError | null): void {
    if (error === null && !activity.stopErrors.has(taskId)) return;
    // A copy published as state, not state itself.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const next = new Map(activity.stopErrors);
    if (error) next.set(taskId, error);
    else next.delete(taskId);
    activity.stopErrors = next;
  }

  /**
   * No end of a task came after its Stop: the live set says whether it still runs. A task only the
   * live set names runs while the set lists it.
   */
  #stopUnconfirmed(session: LiveSession, taskId: string): void {
    const activity = session.parts.activity;
    if (!activity.stopping.includes(taskId)) return;
    activity.stopping = activity.stopping.filter((t) => t !== taskId);
    const task = activity.tasks.get(taskId);
    const listed = activity.live.ids.includes(taskId);
    if (task ? task.status !== 'running' : !listed) return;
    if (task?.background && !listed)
      activity.put({ ...task, status: 'ended', retry: null, endedAt: Date.now() });
    else
      this.#stopError(activity, taskId, {
        kind: 'refused',
        code: 'stopUnconfirmed',
        message: 'Claude Code has not confirmed that the task stopped.',
      });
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

  /** A shell's or monitor's output: the click that opened its view, or a refresh while it shows. */
  taskOutput(id: SessionId, taskId: string, visible: boolean) {
    return this.#rt('taskOutput', (rt) => rt.sessions.taskOutput(id, taskId, visible));
  }

  /**
   * Reads a command's output for its view: `visible: false` for the click that opened it (the
   * passive tail where it can be), `visible: true` while the view shows (ADR 0009's `ViewOpen`
   * grant; the runtime keeps the rate). A read asked again too soon keeps the last one.
   */
  async readOutput(session: LiveSession, taskId: string, visible: boolean): Promise<void> {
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
   * "Cancel this schedule" (the user's click): a message that asks Claude to cancel the job goes
   * to the chat as the user's own, visible in the transcript (queued while a turn runs). No
   * control request cancels a cron or a wakeup; Claude does it, or not, and the job stays listed
   * until the CLI drops it. Only while the chat's process runs (nothing fires without it). It is
   * asked once until the job is gone, or for CANCEL_ASKED_MS: then the click asks again.
   */
  async cancelSchedule(session: LiveSession, job: ScheduledJob): Promise<boolean> {
    const ctx = this.#ctx;
    const activity = session.parts.activity;
    if (!ctx || !session.running || activity.askedToCancel.has(job.id)) return false;
    const message = cancelMessage(
      job,
      jobCall(job, (key) => session.timeline.get(key)),
      formatClock,
    );
    const at = Date.now();
    activity.askedToCancel = published([...activity.askedToCancel, [job.id, at]]);
    setTimeout(() => this.#askedNoMore(activity, job.id, at), CANCEL_ASKED_MS);
    const sent = await ctx.send(session, message, []);
    if (!sent) this.#askedNoMore(activity, job.id, at);
    return sent;
  }

  /** The ask of `at` to cancel a job is over (a later ask stays). */
  #askedNoMore(activity: SessionActivity, jobId: string, at: number): void {
    if (activity.askedToCancel.get(jobId) !== at) return;
    activity.askedToCancel = published([...activity.askedToCancel].filter(([id]) => id !== jobId));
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
