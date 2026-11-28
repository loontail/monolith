// Every project's own tabs. The strip shows one set at a time: the set of the project on screen. Its
// head is the project's chat the user looks at, or the project's New chat page; then come the
// project's documents (its files, its Git, its chats' documents) and the pages opened beside them.
// Going to another chat of the project changes the head only; a chat of another project, or a tab
// of it, brings that project's set, and the others wait as they were left. A page is of no project:
// it can be open in several sets. Pure functions over plain data (strip.ts is one set);
// stores/layout.svelte.ts keeps the sets.

import type { ProjectId } from '$lib/ipc/bindings';
import type { SessionId } from '$lib/runtime/types';
import {
  activate,
  CHAT_TAB,
  closeTabs,
  dropChat,
  emptyStrip,
  headId,
  MAX_CLOSED,
  NEW_TAB,
  restore,
  showHead,
  storable,
  strangers,
  type Known,
  type StoredStrip,
  type Strip,
  type TabRef,
} from './strip';

/** Where closing New chat goes back: the chat that was the head on screen, and the tab that showed. */
export interface Before {
  chatId: SessionId;
  tab: string;
}

export interface TabSets {
  /** The set on screen. */
  shown: Strip;
  /** The other sets, each project's at most once, the last shown first. */
  parked: readonly Strip[];
  /** What was on screen before New chat came. */
  before: Before | null;
}

/** The sets kept in storage besides the one on screen: the most recently shown ones. */
export const MAX_STORED_SETS = 40;

export const emptySets = (): TabSets => ({ shown: emptyStrip(), parked: [], before: null });

/** Every set, the one on screen first. */
export const setsOf = (sets: TabSets): readonly Strip[] => [sets.shown, ...sets.parked];

/** The set of `projectId` (null: the set of no project), on screen or waiting. */
export const setOf = (sets: TabSets, projectId: ProjectId | null): Strip | undefined =>
  setsOf(sets).find((s) => s.projectId === projectId);

/** The same sets with `shown` on screen; the same object when nothing changed. */
export const withShown = (sets: TabSets, shown: Strip): TabSets =>
  shown === sets.shown ? sets : { ...sets, shown };

/** The same sets with `before`; the same object when it is the same. */
const withBefore = (sets: TabSets, before: Before | null): TabSets =>
  sets.before === before ? sets : { ...sets, before };

/**
 * The set of `projectId` changed by `change`, where it is: on screen, or waiting. A project's set
 * never shown yet starts with New chat and waits behind the others.
 */
export function changeSet(sets: TabSets, projectId: ProjectId | null, change: (s: Strip) => Strip): TabSets {
  if (sets.shown.projectId === projectId) return withShown(sets, change(sets.shown));
  const own = sets.parked.find((s) => s.projectId === projectId);
  const next = change(own ?? emptyStrip(projectId));
  if (next === own) return sets;
  const parked = own ? sets.parked.map((s) => (s === own ? next : s)) : [...sets.parked, next];
  return { ...sets, parked };
}

/** Every set changed by `change`; the same object when none changed. */
export function everySet(sets: TabSets, change: (s: Strip) => Strip): TabSets {
  const shown = change(sets.shown);
  const parked = sets.parked.map(change);
  const same = shown === sets.shown && parked.every((s, i) => s === sets.parked[i]);
  return same ? sets : { ...sets, shown, parked };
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

/**
 * `from`'s tabs join `into`'s behind its own, each once, `into` taking the lead: its head, its
 * order, its tab on screen. The open ones open (a second preview is kept), the closed ones can come
 * back.
 */
export function mergeSets(into: Strip, from: Strip): Strip {
  const here = new Set(into.open.map((t) => t.id));
  const preview = into.open.some((t) => t.preview);
  const joined = from.open
    .filter((t) => !here.has(t.id))
    .map((t) => (preview && t.preview ? { ...t, preview: false } : t));
  if (joined.length === 0 && from.closed.length === 0) return into;
  const open = [...into.open, ...joined];
  const ids = new Set([headId(into), ...open.map((t) => t.id), ...(into.temp ? [into.temp] : [])]);
  // `from`'s head is `into`'s from here on.
  const own = (id: string) => (id === CHAT_TAB || id === NEW_TAB ? headId(into) : id);
  const recent = [...new Set([...into.recent, ...from.recent.map(own), ...ids])].filter((id) => ids.has(id));
  const seen = new Set(open.map((t) => t.id));
  const closed: TabRef[] = [];
  for (const t of [...into.closed, ...from.closed]) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    closed.push(t);
  }
  return { ...into, open, recent, closed: closed.slice(0, MAX_CLOSED) };
}

/**
 * The set of `projectId` comes on screen as it was left; one never shown starts with New chat. The
 * set of no project waits only with tabs of its own, and hands them to the first project's set that
 * comes after it (New chat before there was a project, a project added from it).
 */
export function showSet(sets: TabSets, projectId: ProjectId | null): TabSets {
  if (sets.shown.projectId === projectId) return sets;
  const own = sets.parked.find((s) => s.projectId === projectId);
  const left = waiting(sets.shown);
  const rest = sets.parked.filter((s) => s !== own);
  const fresh = own ?? emptyStrip(projectId);
  if (left.projectId === null && projectId !== null)
    return { ...sets, shown: mergeSets(fresh, left), parked: rest };
  const keeps = left.projectId !== null || left.open.length > 0 || left.closed.length > 0;
  return { ...sets, shown: fresh, parked: keeps ? [left, ...rest] : rest };
}

/**
 * The user opens chat `id` of `projectId`: the project's set comes on screen with the chat at its
 * head, and on screen. `stay`: the chat already is the head on screen, beside a page that keeps the
 * focus.
 */
export function showChatSet(
  sets: TabSets,
  id: SessionId,
  projectId: ProjectId | null,
  options: { stay?: boolean } = {},
): TabSets {
  const there = sets.shown.projectId === projectId && sets.shown.chatId === id;
  const next = showSet(sets, projectId);
  const stay = there && options.stay === true;
  return withBefore(withShown(next, showHead(next.shown, id, { stay })), null);
}

/**
 * New chat of `projectId` comes on screen, at the head of the project's set. Closing it goes back
 * to the chat that was on screen before it.
 */
export function showNewSet(sets: TabSets, projectId: ProjectId | null): TabSets {
  const { chatId, temp, back, active } = sets.shown;
  const before = chatId === null ? sets.before : { chatId, tab: temp === null ? active : (back ?? CHAT_TAB) };
  const next = showSet(sets, projectId);
  return withBefore(withShown(next, showHead(next.shown, null)), before);
}

/**
 * The chat whose set showed last before New chat's, of those the window has not left (`left`: an
 * archived or deleted chat); null: New chat is not on screen, or no such chat showed.
 */
export function chatBefore(sets: TabSets, left: (id: SessionId) => boolean = () => false): SessionId | null {
  const id = sets.before?.chatId ?? null;
  if (sets.shown.chatId !== null || id === null) return null;
  return left(id) ? null : id;
}

/** New chat has a close mark while there is a chat to go back to. */
export const newClosable = (sets: TabSets, left?: (id: SessionId) => boolean): boolean =>
  chatBefore(sets, left) !== null;

/**
 * Closing New chat goes back to the chat before it, in its project's set, at the tab that showed
 * then while it is still there. `projectOf`: a chat's project.
 */
export function closeNewSet(
  sets: TabSets,
  projectOf: (id: SessionId) => ProjectId | null,
  left?: (id: SessionId) => boolean,
): TabSets {
  const back = chatBefore(sets, left);
  if (back === null) return sets;
  const tab = sets.before?.tab ?? CHAT_TAB;
  const next = showSet(sets, projectOf(back) ?? sets.shown.projectId);
  return withBefore(withShown(next, activate(showHead(next.shown, back, { stay: true }), tab)), null);
}

/**
 * The window leaves a chat (it was archived or deleted): its documents close everywhere, and where
 * it was the head New chat of its project takes its place. The project's other tabs stay.
 */
export function leaveChatSet(sets: TabSets, id: SessionId): TabSets {
  const left = everySet(sets, (s) => dropChat(s, id));
  return withBefore(left, left.before?.chatId === id ? null : left.before);
}

/** What of a set that goes is left: the open tabs `stays` names; its closed ones go with it. */
function leftOf(s: Strip, stays: (tab: TabRef) => boolean): Strip {
  const gone = s.open.filter((t) => !stays(t)).map((t) => t.id);
  return { ...closeTabs(waiting(s), gone), closed: [] };
}

/**
 * A project is gone: its set goes. Only what `stays` names (the edits the user keeps) joins the set
 * on screen; the rest of it closes, tabs of other projects and pages too. Where the set was on
 * screen, New chat of `into` takes its place.
 */
export function retireSet(
  sets: TabSets,
  projectId: ProjectId,
  into: ProjectId | null,
  stays: (tab: TabRef) => boolean,
): TabSets {
  const own = sets.parked.find((s) => s.projectId === projectId);
  if (own) {
    const parked = sets.parked.filter((s) => s !== own);
    return { ...sets, shown: mergeSets(sets.shown, leftOf(own, stays)), parked };
  }
  if (sets.shown.projectId !== projectId) return sets;
  const to = into === projectId ? null : into;
  const base = sets.parked.find((s) => s.projectId === to);
  const shown = showHead(mergeSets(base ?? emptyStrip(to), leftOf(sets.shown, stays)), null);
  return { ...sets, shown, parked: sets.parked.filter((s) => s !== base) };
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
    if (s.projectId !== null && !k.projects.includes(s.projectId)) projects.add(s.projectId);
  }
  return { chats: [...chats], projects: [...projects] };
}

// ---- Storage ----

/** The sets as they are stored: the one on screen first, then those with tabs, the last shown first. */
export interface StoredSets {
  sets: StoredStrip[];
  before: Before | null;
}

/** Where the record keeps them (an earlier version kept one set per chat beside the other places). */
export const SETS_KEY = 'projectTabs';

export function storableSets(sets: TabSets): StoredSets {
  const parked = sets.parked
    .map(storable)
    .filter((s) => s.open.length > 0 || s.closed.length > 0)
    .slice(0, MAX_STORED_SETS);
  return { sets: [storable(sets.shown), ...parked], before: sets.before };
}

/** What reading the sets back needs besides the chats and projects. */
export interface SetsKnown extends Known {
  projectOf(chat: SessionId): ProjectId | null;
  /** The project New chat starts a chat in: where New chat shows when its project is gone. */
  composer: ProjectId | null;
}

type Raw = Record<string, unknown>;
const record = (value: unknown): Raw | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null;
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/**
 * The sets read back from the layout's record (`SETS_KEY`). A set of a project that is gone is left
 * out; when it was on screen, New chat of the composer's project is. A record of an earlier version,
 * one strip or one set per chat, is read once into one set per project: `migrate`. Either way every
 * tab comes back among its own project's tabs (`ownSets`).
 */
export function restoreSets(raw: unknown, known: SetsKnown): TabSets {
  const value = record(raw) ?? {};
  const kept = record(value[SETS_KEY]);
  const k: SetsKnown = { ...known, chats: [...known.chats], projects: [...known.projects] };
  const sets = kept ? readSets(kept, k) : migrate(value, k);
  const projects = new Set(k.projects);
  const ownerOf = (tab: TabRef): ProjectId | null => {
    const scope = tab.target?.scope;
    const id =
      tab.projectId ??
      (scope?.kind === 'chat' ? k.projectOf(scope.id) : null) ??
      (tab.chatId ? k.projectOf(tab.chatId) : null);
    return id !== null && projects.has(id) ? id : null;
  };
  const [shown = sets.shown, ...parked] = ownSets(setsOf(sets), ownerOf);
  return { ...sets, shown, parked };
}

/**
 * Each tab in its own project's set: a tab of another project the app knows (`ownerOf`) leaves the
 * set it is in, open or closed, for that project's, behind the tabs there; a project that has no set
 * gets one, with its New chat, after the others. A tab of no project (a page) stays where it is. A
 * set whose tab on screen left shows its most recent one that stayed.
 */
export function ownSets(list: readonly Strip[], ownerOf: (tab: TabRef) => ProjectId | null): Strip[] {
  const out = [...list];
  const moved = new Map<ProjectId, Strip>();
  list.forEach((s, i) => {
    const away = (t: TabRef): ProjectId | null => {
      const owner = ownerOf(t);
      return owner !== null && owner !== s.projectId ? owner : null;
    };
    const leaving = [...s.open, ...s.closed].filter((t) => away(t) !== null);
    if (leaving.length === 0) return;
    const gone = new Set(leaving.map((t) => t.id));
    const recent = s.recent.filter((id) => !gone.has(id));
    const active = gone.has(s.active) ? (recent[0] ?? headId(s)) : s.active;
    out[i] = {
      ...s,
      open: s.open.filter((t) => !gone.has(t.id)),
      closed: s.closed.filter((t) => !gone.has(t.id)),
      active,
      back: s.back !== null && gone.has(s.back) ? null : s.back,
      recent: [active, ...recent.filter((id) => id !== active)],
    };
    for (const owner of new Set(leaving.map((t) => away(t) as ProjectId))) {
      const mine = (t: TabRef) => away(t) === owner;
      const as = (t: TabRef): TabRef => (t.projectId === null ? { ...t, projectId: owner } : t);
      const open = s.open.filter(mine).map(as);
      const ids = new Set(open.map((t) => t.id));
      const piece: Strip = {
        ...emptyStrip(owner),
        open,
        recent: [...new Set([NEW_TAB, ...s.recent.filter((id) => ids.has(id)), ...ids])],
        closed: s.closed.filter(mine).map(as),
      };
      const there = moved.get(owner);
      moved.set(owner, there ? mergeSets(there, piece) : piece);
    }
  });
  for (const [owner, piece] of moved) {
    const at = out.findIndex((s) => s.projectId === owner);
    if (at < 0) out.push(piece);
    else out[at] = mergeSets(out[at] as Strip, piece);
  }
  return out;
}

function readSets(kept: Raw, known: SetsKnown): TabSets {
  const projects = new Set(known.projects);
  const chats = new Set(known.chats);
  const read: Strip[] = [];
  let shownGone = false;
  const list = Array.isArray(kept.sets) ? kept.sets.slice(0, MAX_STORED_SETS + 1) : [];
  list.forEach((item, i) => {
    const project = text(record(item)?.projectId);
    const gone = project !== null && !projects.has(project);
    if (gone && i === 0) shownGone = true;
    if (gone || read.some((s) => s.projectId === project)) return;
    read.push(restore(item, known));
  });
  const was = record(kept.before);
  const chat = text(was?.chatId);
  const before = chat !== null && chats.has(chat) ? { chatId: chat, tab: text(was?.tab) ?? CHAT_TAB } : null;
  const sets: TabSets = {
    shown: shownGone ? emptyStrip(null) : (read[0] ?? emptyStrip(null)),
    parked: shownGone ? read : read.slice(1),
    before,
  };
  return shownGone ? showNewSet(sets, known.composer) : sets;
}

/**
 * An earlier version's record: the set on screen (its own fields) and the others (`sets`), one per
 * chat and one of New chat, the last shown first. A chat's set joins its project's, New chat's the
 * composer's project's, the more recent leading (`mergeSets`); a set of a chat that is gone or
 * archived is left out, unless it was on screen: then its project's New chat keeps its tabs (the
 * composer's project's when the chat's project is not known either).
 */
function migrate(value: Raw, known: SetsKnown): TabSets {
  const chats = new Set(known.chats);
  const projects = new Set(known.projects);
  const items = [value, ...(Array.isArray(value.sets) ? value.sets.slice(0, MAX_STORED_SETS) : [])];
  const groups = new Map<ProjectId | null, Strip>();
  const heads: Before[] = [];
  items.forEach((item, i) => {
    const chat = text(record(item)?.chatId);
    if (i > 0 && chat !== null && !chats.has(chat)) return;
    const read = restore(item, { chats: known.chats, projects: known.projects });
    // The stored chat's project, an archived chat's too: the set on screen stays in its project.
    const owner = chat === null ? null : known.projectOf(chat);
    const ours = owner !== null && projects.has(owner);
    const projectId = ours ? owner : known.composer;
    // A chat of a project that is not known heads no set of another project.
    const head = ours ? read.chatId : null;
    const s: Strip = { ...showHead(read, head, { stay: true }), projectId };
    if (head !== null) heads.push({ chatId: head, tab: s.active });
    const there = groups.get(projectId);
    groups.set(projectId, there ? mergeSets(there, s) : s);
  });
  const [shown = emptyStrip(known.composer), ...parked] = [...groups.values()];
  // New chat was on screen: it goes back to the chat that showed before it.
  const before = shown.chatId === null ? (heads[0] ?? null) : null;
  return { shown, parked, before };
}
