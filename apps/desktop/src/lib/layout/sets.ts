// Every chat's own tabs. The strip shows one set at a time: the set of the chat on screen (its chat,
// then the tabs opened while it showed: files, Git, pages, documents) or New chat's (New chat, then
// what was opened before the chat started). Opening another chat brings its set; the others wait as
// they were left, and a tab can be open in several sets. Pure functions over plain data (strip.ts
// is one set); stores/layout.svelte.ts keeps the sets.

import type { ProjectId } from '$lib/ipc/bindings';
import type { SessionId } from '$lib/runtime/types';
import {
  activate,
  CHAT_TAB,
  closeTabs,
  dropChat,
  emptyStrip,
  MAX_CLOSED,
  NEW_TAB,
  openTab,
  restore,
  startChat,
  storable,
  strangers,
  type Known,
  type StoredStrip,
  type Strip,
  type TabRef,
} from './strip';

export interface TabSets {
  /** The set on screen. */
  shown: Strip;
  /** The other sets, each chat's at most once and New chat's (`chatId` null), the last shown first. */
  parked: readonly Strip[];
}

/** The sets kept in storage besides the one on screen: the most recently shown ones. */
export const MAX_STORED_SETS = 40;

export const emptySets = (): TabSets => ({ shown: emptyStrip(), parked: [] });

/** A chat's set as it starts: the chat alone. */
export function chatStrip(id: SessionId): Strip {
  return { chatId: id, open: [], temp: null, active: CHAT_TAB, back: null, recent: [CHAT_TAB], closed: [] };
}

/** Every set, the one on screen first. */
export const setsOf = (sets: TabSets): readonly Strip[] => [sets.shown, ...sets.parked];

/** The set of `chatId` (null: New chat's), on screen or waiting. */
export const setOf = (sets: TabSets, chatId: SessionId | null): Strip | undefined =>
  setsOf(sets).find((s) => s.chatId === chatId);

/** The same sets with `shown` on screen; the same object when nothing changed. */
export const withShown = (sets: TabSets, shown: Strip): TabSets =>
  shown === sets.shown ? sets : { ...sets, shown };

/** Every set changed by `change`; the same object when none changed. */
export function everySet(sets: TabSets, change: (s: Strip) => Strip): TabSets {
  const shown = change(sets.shown);
  const parked = sets.parked.map(change);
  const same = shown === sets.shown && parked.every((s, i) => s === sets.parked[i]);
  return same ? sets : { shown, parked };
}

/** The open tabs of every set, each id once, the set on screen first. */
export function allTabs(sets: TabSets): TabRef[] {
  const out = new Map<string, TabRef>();
  for (const s of setsOf(sets)) for (const tab of s.open) if (!out.has(tab.id)) out.set(tab.id, tab);
  return [...out.values()];
}

/** The tabs of `before` that no set of `after` has: they left the window. */
export function goneTabs(before: TabSets, after: TabSets): TabRef[] {
  const now = new Set(allTabs(after).map((t) => t.id));
  return allTabs(before).filter((t) => !now.has(t.id));
}

/** The ids `before` had open and `after` has not, of one set. */
export function closedIds(before: Strip, after: Strip | undefined): string[] {
  const stays = new Set(after?.open.map((t) => t.id));
  return before.open.map((t) => t.id).filter((id) => !stays.has(id));
}

/** A set as it waits: without Inbox, which shows only over the set it was opened over. */
const waiting = (s: Strip): Strip => (s.temp === null ? s : closeTabs(s, [s.temp]));

/** The set of `chatId` (null: New chat's) comes on screen as it was left; a new one starts fresh. */
export function showSet(sets: TabSets, chatId: SessionId | null): TabSets {
  if (sets.shown.chatId === chatId) return sets;
  const own = sets.parked.find((s) => s.chatId === chatId);
  return {
    shown: own ?? (chatId === null ? emptyStrip() : chatStrip(chatId)),
    parked: [waiting(sets.shown), ...sets.parked.filter((s) => s !== own)],
  };
}

/**
 * The user opens a chat: its set comes on screen at the chat's tab. `stay`: the chat on screen
 * already stands beside a page, which keeps the focus.
 */
export function showChatSet(sets: TabSets, id: SessionId, options: { stay?: boolean } = {}): TabSets {
  if (sets.shown.chatId === id) return options.stay ? sets : withShown(sets, activate(sets.shown, CHAT_TAB));
  const next = showSet(sets, id);
  return withShown(next, activate(next.shown, CHAT_TAB));
}

/** New chat comes on screen: its own set, at New chat. */
export function showNewSet(sets: TabSets): TabSets {
  const next = showSet(sets, null);
  return withShown(next, activate(next.shown, NEW_TAB));
}

/**
 * New chat started chat `id`: New chat's set, wherever it is, becomes the chat's and comes on screen
 * at the chat's tab. The next New chat starts fresh.
 */
export function startChatSet(sets: TabSets, id: SessionId): TabSets {
  if (setOf(sets, id)) return showChatSet(sets, id);
  if (sets.shown.chatId === null) return withShown(sets, startChat(sets.shown, id));
  const draft = sets.parked.find((s) => s.chatId === null);
  return {
    shown: draft ? startChat(draft, id) : chatStrip(id),
    parked: [waiting(sets.shown), ...sets.parked.filter((s) => s !== draft)],
  };
}

/**
 * The chat whose set showed last before New chat's, of those the window has not left (`left`: an
 * archived or deleted chat); null: New chat is not on screen, or no such chat showed.
 */
export function chatBefore(sets: TabSets, left: (id: SessionId) => boolean = () => false): SessionId | null {
  if (sets.shown.chatId !== null) return null;
  return sets.parked.find((s) => s.chatId !== null && !left(s.chatId))?.chatId ?? null;
}

/** New chat has a close mark while there is a chat's set to go back to. */
export const newClosable = (sets: TabSets, left?: (id: SessionId) => boolean): boolean =>
  chatBefore(sets, left) !== null;

/** Closing New chat goes back to the set that showed before it; New chat's own tabs wait. */
export function closeNewSet(sets: TabSets, left?: (id: SessionId) => boolean): TabSets {
  const back = chatBefore(sets, left);
  return back === null ? sets : showSet(sets, back);
}

/**
 * The window leaves a chat (it was archived or deleted): its documents close everywhere, and on
 * screen New chat takes its place. Its set waits, so an Undo of the archive brings it back.
 */
export function leaveChatSet(sets: TabSets, id: SessionId): TabSets {
  const left = everySet(sets, (s) => dropChat(s, id));
  return left.shown.chatId === id ? showNewSet(left) : left;
}

/** `tabs` open in `s` behind its own tabs, none of them coming on screen. */
const joinTabs = (s: Strip, tabs: readonly TabRef[]): Strip =>
  tabs.reduce((d, t) => openTab(d, t, { keep: !t.preview, background: true }), s);

/**
 * A chat that is gone takes its set along: the tabs `stays` names (unsaved edits) wait in New
 * chat's set, the others close.
 */
export function dropChatSet(sets: TabSets, id: SessionId, stays: (id: string) => boolean): TabSets {
  const left = leaveChatSet(sets, id);
  const own = left.parked.find((s) => s.chatId === id);
  if (!own) return left;
  const rest: TabSets = { ...left, parked: left.parked.filter((s) => s !== own) };
  const kept = own.open.filter((t) => stays(t.id));
  if (kept.length === 0) return rest;
  const into = (s: Strip) => joinTabs(s, kept);
  if (rest.shown.chatId === null) return withShown(rest, into(rest.shown));
  const draft = rest.parked.find((s) => s.chatId === null);
  return {
    ...rest,
    parked: draft
      ? rest.parked.map((s) => (s === draft ? into(s) : s))
      : [...rest.parked, into(emptyStrip())],
  };
}

/** The chats and the projects of every set, its closed tabs' too, that `known` is without. */
export function strangersOfSets(sets: TabSets, known: Known): { chats: SessionId[]; projects: ProjectId[] } {
  const k = { chats: [...known.chats], projects: [...known.projects] };
  const chats = new Set<SessionId>();
  const projects = new Set<ProjectId>();
  for (const s of setsOf(sets)) {
    const gone = strangers(s, k);
    for (const id of gone.chats) chats.add(id);
    for (const id of gone.projects) projects.add(id);
  }
  return { chats: [...chats], projects: [...projects] };
}

// ---- Storage ----

/** The set on screen as one strip was stored before there were sets, and the others beside it. */
export type StoredSets = StoredStrip & { sets: StoredStrip[] };

/** The sets as they are stored: those that wait only with tabs of their own, the last shown first. */
export function storableSets(sets: TabSets): StoredSets {
  const parked = sets.parked
    .map(storable)
    .filter((s) => s.open.length > 0 || s.closed.length > 0)
    .slice(0, MAX_STORED_SETS);
  return { ...storable(sets.shown), sets: parked };
}

/**
 * The sets read back from storage. A record of one strip, as an earlier version kept it, is the set
 * on screen. A waiting set of a chat that is gone or archived is left out; the one on screen keeps
 * its tabs in New chat's place (strip.ts `restore`), and New chat's own tabs, open and closed, join
 * them there.
 */
export function restoreSets(raw: unknown, known: Known): TabSets {
  const k = { chats: [...known.chats], projects: [...known.projects] };
  const chats = new Set(k.chats);
  let shown = restore(raw, k);
  const value =
    raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const seen = new Set<SessionId | null>([shown.chatId]);
  const parked: Strip[] = [];
  for (const item of Array.isArray(value.sets) ? value.sets.slice(0, MAX_STORED_SETS) : []) {
    const chat = item !== null && typeof item === 'object' ? (item as Record<string, unknown>).chatId : null;
    if (typeof chat === 'string' && !chats.has(chat)) continue;
    const s = restore(item, k);
    // There is one New chat: its waiting set joins the one on screen when that is New chat's.
    if (s.chatId === null && shown.chatId === null) {
      shown = mergeSets(shown, s);
      continue;
    }
    if (seen.has(s.chatId)) continue;
    seen.add(s.chatId);
    parked.push(s);
  }
  return { shown, parked };
}

/** `from`'s tabs join `into`'s behind its own: the open ones open, the closed ones can come back. */
function mergeSets(into: Strip, from: Strip): Strip {
  const joined = joinTabs(into, from.open);
  const here = new Set([...joined.open, ...joined.closed].map((t) => t.id));
  const closed = [...joined.closed, ...from.closed.filter((t) => !here.has(t.id))].slice(0, MAX_CLOSED);
  return { ...joined, closed };
}
