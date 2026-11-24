// What a chat's CLI is doing besides the conversation, a sub-store of the session store
// (W2-00b): API retries shown on the Working row, the runtime's warning codes of this run,
// its background tasks, and what the conversation's live region announces (CU-22: a
// finished turn, a card that asks; live events only, never a replay). Everything is shown,
// nothing acts.
//
// Background tasks (docs/design/activity.md): W2-13 keeps the minimum, the subagents an
// Agent call launched in the background until their task ends (CU-05 = BT-13). W2-10 adds
// the CLI's task events (started, updated, progress) and the close rules here.

import type { ChatEvent, TaskEndStatus } from '$lib/chat/events';
import type { SessionPart } from './sessionParts';
import type { LiveSession } from './sessions.svelte';

/** One background task of a chat. */
export interface BackgroundTask {
  taskId: string;
  /** The call that launched it (an Agent call's tool use id). */
  toolUseId: string | null;
  kind: 'agent';
  /** `running` until its task ends, then how it ended. */
  status: 'running' | TaskEndStatus;
  /** The task's one-line summary from its end. */
  summary: string | null;
  startedAt: number;
  endedAt: number | null;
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
  /** The CLI retries an API call (attempt, of how many): shown on the Working row. */
  retrying = $state.raw<{ attempt: number | null; maxRetries: number | null } | null>(null);
  /** Runtime warning codes of this run. */
  warnings = $state.raw<string[]>([]);
  /** Background tasks by task id (a new map on every change). */
  // A read-only map replaced as a whole, not mutated in place.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  tasks = $state.raw<ReadonlyMap<string, BackgroundTask>>(new Map());

  /** The background tasks that still run. */
  get running(): BackgroundTask[] {
    return [...this.tasks.values()].filter((t) => t.status === 'running');
  }

  /** Changes one task (a new map, so views follow). */
  put(task: BackgroundTask): void {
    // A copy published as state, not state itself.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const next = new Map(this.tasks);
    next.set(task.taskId, task);
    this.tasks = next;
  }
}

export class ActivityStore implements SessionPart {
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
      case 'status':
        if (event.state !== 'working') session.retrying = null;
        break;
      case 'apiRetry':
        session.retrying = { attempt: event.attempt, maxRetries: event.maxRetries };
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
        activity.put({
          taskId,
          toolUseId: event.toolUseId,
          kind: 'agent',
          status: 'running',
          summary: null,
          startedAt: event.ts,
          endedAt: null,
        });
        break;
      }
      case 'taskEnded': {
        const known =
          (event.taskId ? activity.tasks.get(event.taskId) : undefined) ??
          [...activity.tasks.values()].find(
            (t) => event.toolUseId !== null && t.toolUseId === event.toolUseId,
          );
        // Only the tasks this chat knows of (W2-10 adds the others from task_started).
        if (!known) break;
        activity.put({ ...known, status: event.status, summary: event.summary || null, endedAt: event.ts });
        break;
      }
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

  /** The process ended: nothing it ran runs on. */
  #endAll(session: LiveSession, ts: number): void {
    const activity = session.parts.activity;
    if (activity.running.length === 0) return;
    // A copy published as state, not state itself.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const next = new Map(activity.tasks);
    for (const task of activity.running) next.set(task.taskId, { ...task, status: 'stopped', endedAt: ts });
    activity.tasks = next;
  }
}
