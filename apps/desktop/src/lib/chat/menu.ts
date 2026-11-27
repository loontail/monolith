// The chat menu (docs/design/redesign/chat.md 2.3; plan R29) and what archiving would stop (2.15).
// Pure: the header's ChatMenu draws the entries, chatActions runs them. A chat has four items, an
// archived one four too; an item that cannot run now stays and says why.

import type { MessageKey } from '$lib/i18n/index.svelte';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import { isAgentWork } from './events';

export type ChatMenuId = 'rename' | 'branch' | 'export' | 'archive' | 'unarchive' | 'delete';

export interface ChatMenuEntry {
  id: ChatMenuId;
  label: MessageKey;
  /** Why it cannot run now; null: it can. */
  why: MessageKey | null;
  /** A line stands above it. */
  divider: boolean;
  danger: boolean;
}

/** What the menu needs of a chat. */
export interface ChatMenuFacts {
  archived: boolean;
  /** Monolith's core answers. */
  available: boolean;
  /** The chat has a conversation: a message was sent. */
  started: boolean;
  /** A turn runs or waits for the user. */
  working: boolean;
}

const LABELS: Readonly<Record<ChatMenuId, MessageKey>> = {
  rename: 'lifecycle.rename',
  branch: 'lifecycle.branch',
  export: 'lifecycle.export',
  archive: 'lifecycle.archive',
  unarchive: 'lifecycle.unarchive',
  delete: 'lifecycle.delete',
};

const entry = (id: ChatMenuId, why: MessageKey | null, divider = false): ChatMenuEntry => ({
  id,
  label: LABELS[id],
  why,
  divider,
  danger: id === 'delete',
});

export function chatMenu(f: ChatMenuFacts): ChatMenuEntry[] {
  const offline: MessageKey | null = f.available ? null : 'lifecycle.why.offline';
  const notStarted: MessageKey | null = f.started ? null : 'lifecycle.why.notStarted';
  const empty: MessageKey | null = f.started ? null : 'lifecycle.why.empty';
  if (f.archived)
    return [
      entry('rename', offline),
      entry('export', offline ?? empty),
      entry('unarchive', offline),
      entry('delete', offline, true),
    ];
  return [
    entry('rename', offline),
    entry('branch', offline ?? notStarted ?? (f.working ? 'lifecycle.why.working' : null)),
    entry('export', offline ?? empty),
    entry('archive', offline),
  ];
}

/** Something that runs in a chat and would stop. */
export type ChatWork =
  | {
      key: string;
      kind: 'turn' | 'agent' | 'command';
      /** An agent's or a command's own title, when it has one. */
      title: string | null;
    }
  /** The chat's watchers (the CLI's ambient tasks): how many. */
  | { key: string; kind: 'watcher'; count: number }
  /** A pending wakeup or cron: the CLI's words for it, and when it fires next. */
  | { key: string; kind: 'schedule'; title: string | null; at: number | null }
  /** Work the core found that the window has no facts of (a schedule it could not read). */
  | { key: string; kind: 'other' };

/**
 * What runs in a chat now, as the core counts it when it refuses an archive (`chatWorking`): the
 * turn (a message on its way, a card that waits, the CLI saying it runs), the agents and commands in
 * the background, the watchers and the pending wakeups and crons. An ended process holds nothing.
 */
export function chatWork(session: LiveSession | undefined): ChatWork[] {
  const out: ChatWork[] = [];
  if (!session) return out;
  const running = session.running;
  const activity = session.parts.activity;
  const cliBusy = activity.cliState === 'running' || activity.cliState === 'requiresAction';
  if (session.sending || (running && (session.working || session.openCards.length > 0 || cliBusy)))
    out.push({ key: 'turn', kind: 'turn', title: null });
  if (!running) return out;
  for (const task of activity.stoppable)
    out.push({
      key: `task:${task.taskId}`,
      kind: isAgentWork(task.kind) ? 'agent' : 'command',
      title: task.title || task.workflowName || task.subagentType || null,
    });
  if (activity.live.ambient > 0) out.push({ key: 'watcher', kind: 'watcher', count: activity.live.ambient });
  for (const job of activity.schedule)
    out.push({ key: `job:${job.id}`, kind: 'schedule', title: job.humanSchedule, at: job.nextFireAt });
  return out;
}

/**
 * The list of "Stop and archive?" after the core refused with `chatWorking`: what the window knows,
 * or, when it knows nothing, one row that says work runs (the core never refuses for nothing).
 */
export function refusedWork(session: LiveSession | undefined): ChatWork[] {
  const work = chatWork(session);
  return work.length > 0 ? work : [{ key: 'other', kind: 'other' }];
}

/** The chat has a conversation to branch or export: a message was sent. */
export function hasConversation(session: LiveSession | undefined, storedTitle: string): boolean {
  const said = session?.timeline.items.some((item) => item.kind === 'user' || item.kind === 'injected');
  // Until its history is read, the title its first message gave it says so.
  return said === true || (session?.loaded !== true && storedTitle.trim() !== '');
}
