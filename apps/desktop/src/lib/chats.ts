// Pure helpers for chats (sessions): their states and lists.

import type { ChatMark } from '$lib/attention/marks';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { ProjectId, SessionListItem, SessionStatus } from '$lib/ipc/client';
import { plainTitle } from '$lib/layout/title';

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

// ---- Forks ----

type Item = Pick<SessionListItem, 'session'>;

/** The chat a fork (Fork in the chat menu) continues; null for any other chat, a hand-off too. */
export function forkParent(item: Item): string | null {
  const fork = item.session.fork;
  return fork && fork.kind === 'branch' && fork.failed !== true ? fork.parent : null;
}

/**
 * A fork that still has its parent's title, as it starts: its number among the forks of its parent,
 * oldest first (1, 2, ...), so its name tells it from the parent and from its sisters. Null for a
 * chat that is no fork or was renamed. `title`: the fork's title now.
 */
export function forkNumber(item: Item, title: string, chats: readonly Item[]): number | null {
  const parent = forkParent(item);
  if (parent === null || title.trim() !== (item.session.fork?.parentTitle ?? '').trim()) return null;
  const sisters = chats
    .filter((c) => forkParent(c) === parent)
    .sort((a, b) => a.session.createdAt - b.session.createdAt || a.session.id.localeCompare(b.session.id));
  const at = sisters.findIndex((c) => c.session.id === item.session.id);
  return at < 0 ? 1 : at + 1;
}

/**
 * The name a chat goes by, or what a chat without a title reads as. A fork that still has its
 * parent's title says whose fork it is and its number among the parent's forks, and names the
 * parent as the parent itself is named, so a fork of a fork reads "Fork of Fork of …". `raw`: a
 * chat's title now; `chats`: the chats the window knows.
 */
export function chatName<T extends Item>(
  item: T,
  chats: readonly T[],
  raw: (chat: T) => string,
  t: (key: MessageKey, params?: Params) => string,
): string {
  const name = (chat: T, seen: Set<string>): string => {
    seen.add(chat.session.id);
    const own = raw(chat);
    const plain = plainTitle(own) || t('shell.tab.new');
    const n = forkNumber(chat, own, chats);
    if (n === null) return plain;
    const parent = chats.find((c) => c.session.id === forkParent(chat));
    // A parent is named once: chats that fork each other (never made so) end the name there.
    const title = parent && !seen.has(parent.session.id) ? name(parent, seen) : plain;
    return n === 1 ? t('shell.chat.fork', { title }) : t('shell.chat.forkNumber', { title, n });
  };
  return name(item, new Set());
}

/**
 * A list of chats with every fork right under its parent, when the list has it (forks of forks
 * deeper), each with its depth. A family stands where its most recent chat would; `chats` come most
 * recent first, and so do the forks under one parent.
 */
export function nestForks(chats: readonly SessionListItem[]): { chat: SessionListItem; depth: number }[] {
  const here = new Set(chats.map((c) => c.session.id));
  const kids = new Map<string, SessionListItem[]>();
  const roots: SessionListItem[] = [];
  for (const chat of chats) {
    const parent = forkParent(chat);
    if (parent !== null && parent !== chat.session.id && here.has(parent))
      kids.set(parent, [...(kids.get(parent) ?? []), chat]);
    else roots.push(chat);
  }
  const latest = (chat: SessionListItem, seen: Set<string>): number => {
    seen.add(chat.session.id);
    const under = (kids.get(chat.session.id) ?? []).filter((k) => !seen.has(k.session.id));
    return Math.max(lastActivity(chat), ...under.map((k) => latest(k, seen)));
  };
  const order = roots
    .map((chat, i) => ({ chat, i, at: latest(chat, new Set()) }))
    .sort((a, b) => b.at - a.at || a.i - b.i);
  const out: { chat: SessionListItem; depth: number }[] = [];
  const placed = new Set<string>();
  const visit = (chat: SessionListItem, depth: number) => {
    if (placed.has(chat.session.id)) return;
    placed.add(chat.session.id);
    out.push({ chat, depth });
    for (const kid of kids.get(chat.session.id) ?? []) visit(kid, depth + 1);
  };
  for (const { chat } of order) visit(chat, 0);
  // Parents that fork each other (never made so): each still has its row.
  for (const chat of chats) visit(chat, 0);
  return out;
}
