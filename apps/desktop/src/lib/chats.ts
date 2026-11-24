// Pure helpers for chats (sessions) in the sidebar, the title bar and the palette.

import type { ProjectId, SessionListItem, SessionStatus } from '$lib/ipc/client';
import type { ProfileView } from '$lib/runtime/types';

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

/** The projects with a live (not archived) chat that needs the user. */
export function waitingProjects(items: readonly SessionListItem[]): Set<ProjectId> {
  const out = new Set<ProjectId>();
  for (const item of items)
    if (!item.session.archived && rowState(item) === 'attention') out.add(item.session.projectId);
  return out;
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

/** The archived chats (the sidebar's Archived section, W3-08), most recently active first. */
export function archivedChats(items: readonly SessionListItem[]): SessionListItem[] {
  return items.filter((item) => item.session.archived).sort(byActivity);
}

/** How many chats an expanded project shows before "Show all (N)". */
export const VISIBLE_CHATS = 5;

export function visibleChats<T>(chats: readonly T[], showAll: boolean): { shown: T[]; hidden: number } {
  if (showAll || chats.length <= VISIBLE_CHATS) return { shown: [...chats], hidden: 0 };
  return { shown: chats.slice(0, VISIBLE_CHATS), hidden: chats.length - VISIBLE_CHATS };
}

export interface ChatCounts {
  /** Open interactions (approvals, questions) waiting across all live chats. */
  inbox: number;
  background: number;
  archived: number;
}

export function chatCounts(items: readonly SessionListItem[]): ChatCounts {
  const counts: ChatCounts = { inbox: 0, background: 0, archived: 0 };
  for (const item of items) {
    if (item.session.archived) {
      counts.archived += 1;
      continue;
    }
    counts.inbox += item.openInteractions;
    if (item.session.status.state === 'background') counts.background += 1;
  }
  return counts;
}

/** Chats of one project, archived ones included (a project with chats cannot be removed). */
export function projectChatCount(items: readonly SessionListItem[], projectId: ProjectId): number {
  return items.filter((item) => item.session.projectId === projectId).length;
}

/** Profile colours come from the database: only #rrggbb reaches a style property. */
export function safeColor(value: string, fallback = 'var(--faint)'): string {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

/** Black or white text, whichever reads better on a #rrggbb background. */
export function inkOn(color: string): '#0a0a0a' | '#fafafa' {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!match) return '#fafafa';
  const [r, g, b] = match.slice(1).map((h) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.3 ? '#0a0a0a' : '#fafafa';
}

/** One or two letters for an avatar: the first letters of the first two words. */
export function initials(label: string): string {
  const words = label
    .trim()
    .split(/[\s._-]+/u)
    .filter(Boolean);
  const letters = words.slice(0, 2).map((w) => [...w][0] ?? '');
  const text = letters.join('').toLocaleUpperCase();
  return text === '' ? '?' : text;
}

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

/**
 * The account new chats start with (profiles.md T4), from the live views (`profiles_list`):
 * the saved choice unless it was removed, else the first signed-in account, else the first
 * one left. A removed account never is, and a signed-out choice stays (it reads "Sign in").
 */
export function defaultProfile<T extends Pick<ProfileView, 'profile' | 'removed' | 'signIn'>>(
  views: readonly T[],
  saved: string | null,
): T | null {
  const live = views.filter((v) => !v.removed);
  return (
    live.find((v) => v.profile.id === saved) ?? live.find((v) => v.signIn === 'signedIn') ?? live[0] ?? null
  );
}
