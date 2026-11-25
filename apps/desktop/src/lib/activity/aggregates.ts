// Background work across chats (W3-01b, docs/design/activity.md "Aggregates (W3-01b)"): one
// chat's count for its sidebar row and its chat tab, a project's sum, and the app-wide list
// behind the title bar's popover (and W3-11's status bar). Every number comes from the CLI's
// live set and the chat's pending jobs, exactly as the activity line and the Activity tab's
// header count them (`backgroundCounts`; brief §8.5), never from start and end pairs. Pure
// functions over what the stores hold: nothing here writes anything, and nothing names or
// offers an account (C5).

import type { LiveTask, ScheduledJob } from '$lib/chat/events';
import { lastActivity } from '$lib/chats';
import type { SessionListItem } from '$lib/ipc/client';
import type { BackgroundTask } from '$lib/stores/activity.svelte';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import { COUNT_ORDER, backgroundCounts, flatten, runningTree, type Count, type TaskNode } from './model';

/** What a chat's activity part holds that the counts read. */
export interface BackgroundFacts {
  /** The CLI's live set (ambient tasks are not listed in it). */
  readonly liveTasks: readonly LiveTask[];
  /** Pending wakeups and crons. */
  readonly schedule: readonly ScheduledJob[];
}

/** One chat's (or a sum of chats') background work. */
export interface Background {
  /** Tasks in the CLI's live set: agents, commands, workflows, watchers the user asked for. */
  readonly running: number;
  /** Pending wakeups and crons. */
  readonly scheduled: number;
  /** `running + scheduled`: the number every aggregate shows. */
  readonly total: number;
  /** By kind, in the Activity tab header's order ("2 agents · 1 command · 1 scheduled"). */
  readonly counts: readonly Count[];
}

export const NO_BACKGROUND: Background = Object.freeze({ running: 0, scheduled: 0, total: 0, counts: [] });

/** A chat's background work, from its live set and its pending jobs. */
export function chatBackground(facts: BackgroundFacts | null | undefined): Background {
  if (!facts) return NO_BACKGROUND;
  const running = facts.liveTasks.length;
  const scheduled = facts.schedule.length;
  if (running + scheduled === 0) return NO_BACKGROUND;
  return {
    running,
    scheduled,
    total: running + scheduled,
    counts: backgroundCounts(facts.liveTasks, facts.schedule),
  };
}

/** The sum of several chats' work (a project row, the title bar), kinds in the same order. */
export function sumBackground(list: Iterable<Background>): Background {
  let running = 0;
  let scheduled = 0;
  // A local tally, not state.
  const by = new Map<Count['kind'], number>();
  for (const b of list) {
    running += b.running;
    scheduled += b.scheduled;
    for (const c of b.counts) by.set(c.kind, (by.get(c.kind) ?? 0) + c.count);
  }
  if (running + scheduled === 0) return NO_BACKGROUND;
  return {
    running,
    scheduled,
    total: running + scheduled,
    counts: COUNT_ORDER.flatMap((kind) => {
      const count = by.get(kind) ?? 0;
      return count > 0 ? [{ kind, count }] : [];
    }),
  };
}

/** One chat in the app-wide list. */
export interface ChatBackground {
  readonly sessionId: string;
  readonly background: Background;
}

/** Background work app-wide: every chat that has some, and the sum. */
export interface AppBackground {
  readonly total: Background;
  /** The chats with work, in the order given (the caller sorts them like the sidebar). */
  readonly chats: readonly ChatBackground[];
}

export const NO_APP_BACKGROUND: AppBackground = Object.freeze({ total: NO_BACKGROUND, chats: [] });

/** Every chat with background work, and the app-wide sum (the title bar, W3-11's status bar). */
export function appBackground(chats: Iterable<readonly [string, BackgroundFacts]>): AppBackground {
  const out: ChatBackground[] = [];
  for (const [sessionId, facts] of chats) {
    const background = chatBackground(facts);
    if (background.total > 0) out.push({ sessionId, background });
  }
  if (out.length === 0) return NO_APP_BACKGROUND;
  return { total: sumBackground(out.map((c) => c.background)), chats: out };
}

/** A chat of the title bar's popover: its sidebar row, its live state and its work. */
export interface RunningEntry {
  readonly chat: SessionListItem;
  readonly session: LiveSession;
  readonly background: Background;
}

/**
 * The popover's chats, ordered as the sidebar orders them (most recently active first). A
 * chat the list no longer has (deleted) or with no live state is left out.
 */
export function runningEntries(
  work: AppBackground,
  chatOf: (id: string) => SessionListItem | undefined,
  sessionOf: (id: string) => LiveSession | undefined,
): RunningEntry[] {
  return work.chats
    .flatMap((c) => {
      const chat = chatOf(c.sessionId);
      const session = sessionOf(c.sessionId);
      return chat && session ? [{ chat, session, background: c.background }] : [];
    })
    .sort((a, b) => lastActivity(b.chat) - lastActivity(a.chat));
}

/** A row of the title bar's popover: one task of a chat's live set. */
export interface LiveRow {
  /** The registry's task when it knows it running (its title, start, call), else the set's row. */
  readonly node: TaskNode;
  /** The registry knows it running, so its Stop and "Show in chat" can name it. */
  readonly known: boolean;
}

/**
 * The tasks of a chat's live set, as a tree that follows `parentTaskId` (the Activity tab's
 * order), each with the registry's facts when it has them. Exactly the tasks the count
 * counts: a foreground task of the turn is not in the set, and is not listed.
 */
export function liveRows(live: readonly LiveTask[], known: ReadonlyMap<string, BackgroundTask>): LiveRow[] {
  const ids = new Set<string>();
  const tasks = live.map((row): BackgroundTask => {
    const task = known.get(row.taskId);
    if (task && task.status === 'running' && !task.ambient) {
      ids.add(row.taskId);
      return task;
    }
    return {
      taskId: row.taskId,
      toolUseId: null,
      kind: row.kind,
      title: row.description,
      subagentType: row.subagentType,
      workflowName: null,
      prompt: null,
      model: null,
      runId: row.runId,
      parentTaskId: row.parentTaskId,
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
      // Not known: listed after the known ones, and no elapsed time is shown for it.
      startedAt: Number.MAX_SAFE_INTEGER,
      endedAt: null,
    };
  });
  return flatten(runningTree(tasks)).map((node) => ({ node, known: ids.has(node.task.taskId) }));
}

/**
 * The chat tab's state (the old header's "Background" pill, roadmap W3-01b): a chat whose turn
 * is over while its background work runs on reads "Background", not "Idle". Every other state
 * says more (working, needs you, failed, interrupted, a result not yet seen) and stays.
 */
export function showsBackground(state: string | null, background: Background): boolean {
  return state === 'idle' && background.total > 0;
}
