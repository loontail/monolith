// Pure helpers for chats (sessions): their states and lists.

import type { ChatMark } from '$lib/attention/marks';
import type { ProjectId, SessionListItem, SessionStatus } from '$lib/ipc/client';

/**
 * What a chat's state means to the user (ux-audit P1-5); each also has an icon or text,
 * never hue alone. Process facts (running or not) are not states: a chat without a process
 * is idle, not done. `interrupted`: an app exit cut its turn or wait; `result`: a finished
 * answer the user has not opened yet (the sidebar's "•").
 */
export type ChatState = 'working' | 'attention' | 'error' | 'interrupted' | 'result' | 'idle';

export const CHAT_STATES: readonly ChatState[] = [
  'working',
  'attention',
  'error',
  'interrupted',
  'result',
  'idle',
];

/** The state a stored status alone says (no `interrupted` or `result`: see `rowState`). */
export function chatState(status: SessionStatus): ChatState {
  switch (status.state) {
    case 'starting':
    case 'working':
    case 'background':
      return 'working';
    case 'blocked':
      return 'attention';
    case 'failed':
      return 'error';
    default:
      // `exited` included: the chat resumes with its next message (UX-P1-done).
      return 'idle';
  }
}

/**
 * A chat row's state, in this order: working, needs you (a block or an open card), failed,
 * interrupted by an app exit, a result not yet seen (`unseen`, the UI's own record), idle.
 * The project counts use the same function, so they always match the rows.
 */
export function rowState(
  item: Pick<SessionListItem, 'session' | 'openInteractions'> & { interrupted?: boolean },
  unseen = false,
): ChatState {
  const state = chatState(item.session.status);
  if (state === 'attention' || (state !== 'error' && item.openInteractions > 0)) return 'attention';
  if (state !== 'idle') return state;
  if (item.session.status.state === 'exited' && item.interrupted === true) return 'interrupted';
  return unseen ? 'result' : 'idle';
}

/** Most recent activity first. */
export function lastActivity(item: SessionListItem): number {
  return item.lastEventAt ?? item.session.createdAt;
}

const byActivity = (a: SessionListItem, b: SessionListItem) => lastActivity(b) - lastActivity(a);

/** Non-archived chats per project, most recently active first. */
export function chatsByProject(items: readonly SessionListItem[]): Map<ProjectId, SessionListItem[]> {
  const groups = new Map<ProjectId, SessionListItem[]>();
  for (const item of items) {
    if (item.session.archived) continue;
    const list = groups.get(item.session.projectId) ?? [];
    list.push(item);
    groups.set(item.session.projectId, list);
  }
  for (const list of groups.values()) list.sort(byActivity);
  return groups;
}

/** How many of a project's chats are always listed. */
export const LISTED_CHATS = 5;

export interface ListedOptions {
  /** "Show all". */
  all: boolean;
  /** The open chat. */
  openId: string | null;
  marks(chat: SessionListItem): ChatMark | null;
}

/**
 * The chats an expanded project lists: its most recent ones, and every chat that needs the user,
 * works or is the open one, however old it is. `chats` and the result come most recent first.
 */
export function listedChats(
  chats: readonly SessionListItem[],
  { all, openId, marks }: ListedOptions,
): { shown: SessionListItem[]; hidden: number } {
  const listed = (chat: SessionListItem, i: number): boolean => {
    if (all || i < LISTED_CHATS || chat.session.id === openId) return true;
    const mark = marks(chat);
    return mark === 'needsYou' || mark === 'working';
  };
  const shown = chats.filter(listed);
  return { shown, hidden: chats.length - shown.length };
}

/** Chats of one project, archived ones included (a project with chats cannot be removed). */
export function projectChatCount(items: readonly SessionListItem[], projectId: ProjectId): number {
  return items.filter((item) => item.session.projectId === projectId).length;
}

// Colours and letters live in ./identity; here until the last importer moved.
export { initials, inkOn, safeColor } from './identity';

/**
 * The project a new chat starts in: the one chosen for the composer, else the project of
 * the most recently active chat, else the first project.
 */
export function composerProject<T extends { id: ProjectId; missing: boolean }>(
  projects: readonly T[],
  chats: readonly SessionListItem[],
  chosen: ProjectId | null,
): T | null {
  const find = (id: ProjectId | null | undefined) => projects.find((p) => p.id === id);
  const recent = [...chats].filter((c) => !c.session.archived).sort(byActivity)[0];
  return (
    find(chosen) ?? find(recent?.session.projectId) ?? projects.find((p) => !p.missing) ?? projects[0] ?? null
  );
}
