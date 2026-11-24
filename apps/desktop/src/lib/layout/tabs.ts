// The centre's tab sets (W3-13 phase B, docs/design/ide-layout.md §2): one set per project,
// the chat tab first and pinned, then files, diffs and repo views in the user's order. One
// tab is on screen at a time (no splits). A preview tab (a single click on a path) is
// replaced by the next preview until the user keeps it. Pure functions over plain data, so
// the model is tested without a window; stores/layout.svelte.ts keeps the sets.

import type { WsScope } from '$lib/ipc/bindings';

/** The tab kinds of CENTER_TAB_KINDS (stores/ui.svelte.ts). */
export type TabKind = 'chat' | 'file' | 'preview' | 'diff' | 'review' | 'gitRepo' | 'browser';

/** Where a file, diff or repo tab points: a root by its folder (ids last one run) and a path in it. */
export interface TabTarget {
  /** The scope whose roots hold `base` (a chat's or a project's). */
  scope: WsScope;
  /** The root's folder as Windows shows it. */
  base: string;
  /** Relative to `base`, with `/`; "" is the root itself. */
  path: string;
}

export interface TabRef {
  /** Unique in its set: `chat` for the pinned chat tab, `chat:<id>` for a kept chat. */
  readonly id: string;
  readonly kind: TabKind;
  /** The name on the tab (a chat tab shows its chat's title instead). */
  title: string;
  /** A kept chat tab's chat; the pinned chat tab follows the sidebar (null). */
  chatId?: string | null;
  target?: TabTarget;
  /** The line a path link asked for (1-based). */
  line?: number | null;
  /**
   * Text to find when no line is known (an Edit's new text: the tab opens at the change).
   * A review tab: the file to show first. Its `line`: the turn to show first.
   */
  find?: string | null;
  /** Replaced by the next preview until kept. */
  preview?: boolean;
}

export interface TabSet {
  tabs: TabRef[];
  active: string;
  /** Tab ids, most recently active first (Ctrl+Tab). */
  recent: string[];
  /** Closed tabs, the last closed first (Ctrl+Shift+T). */
  closed: TabRef[];
}

/** The pinned chat tab's id: it is always first and never closes. */
export const CHAT_TAB = 'chat';
export const MAX_TABS = 60;
export const MAX_CLOSED = 20;

export function chatTab(): TabRef {
  return { id: CHAT_TAB, kind: 'chat', title: '', chatId: null };
}

export function emptySet(): TabSet {
  return { tabs: [chatTab()], active: CHAT_TAB, recent: [CHAT_TAB], closed: [] };
}

/** The id of a tab for `target` of `kind` (case-insensitive folders, as on Windows). */
export function targetId(kind: TabKind, target: TabTarget): string {
  return `${kind}:${target.base.toLowerCase()}|${target.path}`;
}

/** Tabs that are chats: the pinned one and the kept ones. They stay at the front. */
const isChat = (tab: TabRef) => tab.kind === 'chat';

/** Whether `id` can be closed: everything but the pinned chat tab. */
export function closable(id: string): boolean {
  return id !== CHAT_TAB;
}

function touch(recent: readonly string[], id: string): string[] {
  return [id, ...recent.filter((x) => x !== id)];
}

/** Makes `id` the active tab. */
export function activate(set: TabSet, id: string): TabSet {
  if (!set.tabs.some((t) => t.id === id)) return set;
  return { ...set, active: id, recent: touch(set.recent, id) };
}

export interface OpenOptions {
  /** A kept tab (Ctrl+click, a double click); otherwise a preview. */
  keep?: boolean;
  /** Open without switching to it (a middle click). */
  background?: boolean;
}

/**
 * Opens `tab`: an open tab with the same id is activated (and kept when asked, with its
 * line updated); a new preview replaces the current preview in place; a new kept tab goes
 * right after the active tab (chats stay at the front).
 */
export function openTab(set: TabSet, tab: TabRef, options: OpenOptions = {}): TabSet {
  const keep = options.keep === true || tab.kind === 'chat';
  const existing = set.tabs.find((t) => t.id === tab.id);
  let tabs: TabRef[];
  if (existing) {
    tabs = set.tabs.map((t) =>
      t.id === tab.id
        ? { ...t, line: tab.line ?? t.line, find: tab.find ?? t.find, preview: keep ? false : t.preview }
        : t,
    );
  } else {
    const fresh: TabRef = { ...tab, preview: !keep };
    const previewAt = keep ? -1 : set.tabs.findIndex((t) => t.preview);
    if (previewAt >= 0) {
      tabs = set.tabs.map((t, i) => (i === previewAt ? fresh : t));
    } else {
      const lastChat = set.tabs.findLastIndex(isChat);
      const activeAt = set.tabs.findIndex((t) => t.id === set.active);
      const at = fresh.kind === 'chat' ? lastChat + 1 : Math.max(activeAt, lastChat) + 1;
      tabs = [...set.tabs.slice(0, at), fresh, ...set.tabs.slice(at)];
    }
    // A full set drops its least recent closable tab.
    if (tabs.length > MAX_TABS) {
      const victim = [...set.recent].reverse().find((id) => closable(id) && id !== tab.id);
      if (victim) tabs = tabs.filter((t) => t.id !== victim);
    }
  }
  const next: TabSet = {
    ...set,
    tabs,
    recent: set.recent.filter((id) => tabs.some((t) => t.id === id)),
  };
  if (!next.recent.includes(tab.id)) next.recent = [...next.recent, tab.id];
  return options.background ? next : activate(next, tab.id);
}

/** Keeps a preview tab (its name stops being italic). */
export function keepTab(set: TabSet, id: string): TabSet {
  return { ...set, tabs: set.tabs.map((t) => (t.id === id ? { ...t, preview: false } : t)) };
}

/** Closes tabs; the pinned chat tab never closes. The active one hands over to the most recent. */
export function closeTabs(set: TabSet, ids: readonly string[]): TabSet {
  const gone = new Set(ids.filter(closable));
  if (gone.size === 0) return set;
  const tabs = set.tabs.filter((t) => !gone.has(t.id));
  const closedTabs = set.tabs.filter((t) => gone.has(t.id)).reverse();
  const recent = set.recent.filter((id) => !gone.has(id));
  const active = gone.has(set.active) ? (recent[0] ?? CHAT_TAB) : set.active;
  return {
    tabs,
    active,
    recent: touch(recent, active),
    closed: [...closedTabs.map((t) => ({ ...t, preview: false })), ...set.closed].slice(0, MAX_CLOSED),
  };
}

export const closeTab = (set: TabSet, id: string) => closeTabs(set, [id]);

/** Close others: everything closable except `id`. */
export function closeOthers(set: TabSet, id: string): TabSet {
  return activate(
    closeTabs(
      set,
      set.tabs.filter((t) => t.id !== id).map((t) => t.id),
    ),
    id,
  );
}

/** Close to the right of `id`. */
export function closeToRight(set: TabSet, id: string): TabSet {
  const at = set.tabs.findIndex((t) => t.id === id);
  return at < 0
    ? set
    : closeTabs(
        set,
        set.tabs.slice(at + 1).map((t) => t.id),
      );
}

/** Reopens the last closed tab (kept). */
export function reopenClosed(set: TabSet): TabSet {
  const [last, ...rest] = set.closed;
  if (!last) return set;
  return { ...openTab({ ...set, closed: rest }, last, { keep: true }) };
}

/**
 * The tab `step` away from the active one: in most-recent order (Ctrl+Tab) or in strip order
 * (Ctrl+PageDown), wrapping around.
 */
export function neighbour(set: TabSet, step: 1 | -1, order: 'recent' | 'strip'): string {
  const ids = order === 'recent' ? set.recent : set.tabs.map((t) => t.id);
  if (ids.length < 2) return set.active;
  const at = Math.max(0, ids.indexOf(set.active));
  return ids[(at + step + ids.length) % ids.length] ?? set.active;
}

/** Moves a tab to `index`; chats stay in front of the rest, the pinned chat tab first. */
export function moveTab(set: TabSet, id: string, index: number): TabSet {
  const tab = set.tabs.find((t) => t.id === id);
  if (!tab || id === CHAT_TAB) return set;
  const rest = set.tabs.filter((t) => t.id !== id);
  const chats = rest.filter(isChat).length;
  const lo = tab.kind === 'chat' ? 1 : chats;
  const hi = tab.kind === 'chat' ? chats : rest.length;
  const at = Math.min(hi, Math.max(lo, index));
  return { ...set, tabs: [...rest.slice(0, at), tab, ...rest.slice(at)] };
}

/**
 * Points tab `id` at another file (a rename or move, W3-14): it takes `next`'s id, title and
 * target, keeps its place, and the recent and closed lists follow.
 */
export function retargetTab(set: TabSet, id: string, next: TabRef): TabSet {
  if (!set.tabs.some((t) => t.id === id) || (next.id !== id && set.tabs.some((t) => t.id === next.id)))
    return set;
  const swap = (x: string) => (x === id ? next.id : x);
  return {
    ...set,
    tabs: set.tabs.map((t) =>
      t.id === id ? { ...t, id: next.id, title: next.title, target: next.target } : t,
    ),
    active: swap(set.active),
    recent: set.recent.map(swap),
  };
}

/** Updates a tab's title or line (a renamed file, a link to another line). */
export function patchTab(set: TabSet, id: string, patch: Partial<Pick<TabRef, 'title' | 'line'>>): TabSet {
  return { ...set, tabs: set.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
}

/** A web page's tab: its address is the page's, so it is never stored (W4-08b). */
const isWebPage = (tab: TabRef) => tab.kind === 'browser' && !tab.target;

/**
 * The set as it is stored: without the browser's web tabs. Where the user browsed stays in the
 * identity's own folder; an HTML file's tab is a file's, and is kept.
 */
export function storable(set: TabSet): TabSet {
  if (![...set.tabs, ...set.closed].some(isWebPage)) return set;
  const tabs = set.tabs.filter((t) => !isWebPage(t));
  const here = (id: string) => tabs.some((t) => t.id === id);
  const recent = set.recent.filter(here);
  return {
    tabs,
    active: here(set.active) ? set.active : (recent[0] ?? CHAT_TAB),
    recent,
    closed: set.closed.filter((t) => !isWebPage(t)),
  };
}

const KINDS: readonly TabKind[] = ['chat', 'file', 'preview', 'diff', 'review', 'gitRepo', 'browser'];

function validTarget(value: unknown): TabTarget | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const scope = v.scope as Record<string, unknown> | undefined;
  if (typeof v.base !== 'string' || typeof v.path !== 'string' || !scope) return undefined;
  if ((scope.kind !== 'chat' && scope.kind !== 'project') || typeof scope.id !== 'string') return undefined;
  return { scope: { kind: scope.kind, id: scope.id } as WsScope, base: v.base, path: v.path };
}

/** A set read back from storage: unknown entries dropped, the pinned chat tab first. */
export function restoreSet(raw: unknown): TabSet {
  const set = emptySet();
  if (!raw || typeof raw !== 'object') return set;
  const value = raw as Record<string, unknown>;
  const read = (list: unknown): TabRef[] =>
    (Array.isArray(list) ? list : []).flatMap((t): TabRef[] => {
      if (!t || typeof t !== 'object') return [];
      const v = t as Record<string, unknown>;
      if (typeof v.id !== 'string' || !KINDS.includes(v.kind as TabKind) || v.id === CHAT_TAB) return [];
      const kind = v.kind as TabKind;
      const target = validTarget(v.target);
      if (kind === 'chat' && typeof v.chatId !== 'string') return [];
      if (kind !== 'chat' && !target) return [];
      return [
        {
          id: v.id,
          kind,
          title: typeof v.title === 'string' ? v.title : '',
          chatId: kind === 'chat' ? (v.chatId as string) : undefined,
          target,
          line: typeof v.line === 'number' ? v.line : null,
          find: typeof v.find === 'string' ? v.find.slice(0, 400) : null,
          preview: v.preview === true,
        },
      ];
    });
  const tabs = [set.tabs[0] as TabRef, ...read(value.tabs)].slice(0, MAX_TABS);
  // Chats in front, whatever the stored order.
  const ordered = [...tabs.filter(isChat), ...tabs.filter((t) => !isChat(t))];
  const ids = new Set(ordered.map((t) => t.id));
  const unique = ordered.filter((t, i) => ordered.findIndex((x) => x.id === t.id) === i);
  const active = typeof value.active === 'string' && ids.has(value.active) ? value.active : CHAT_TAB;
  const recent = (Array.isArray(value.recent) ? value.recent : []).filter(
    (id): id is string => typeof id === 'string' && ids.has(id),
  );
  return {
    tabs: unique,
    active,
    recent: touch(recent.length ? recent : unique.map((t) => t.id), active),
    closed: read(value.closed).slice(0, MAX_CLOSED),
  };
}
