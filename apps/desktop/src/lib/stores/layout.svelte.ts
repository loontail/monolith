// The window's layout state (W3-13 phase B, docs/design/ide-layout.md §2, §5, §8): one tab
// set per project, the context panel's sections per project, its width for the window,
// and the bottom panel's height per project. Everything here is a per-window convenience
// kept in the webview's storage (like the sidebar's expanded set), never a setting and never
// sent anywhere. Opening a tab never writes to a chat (C4).

import type { ProjectView } from './ui.svelte';
import {
  activate,
  CHAT_TAB,
  closeOthers,
  closeTab,
  closeTabs,
  closeToRight,
  emptySet,
  keepTab,
  moveTab,
  neighbour,
  openTab,
  patchTab,
  reopenClosed,
  restoreSet,
  retargetTab,
  storable,
  type OpenOptions,
  type TabRef,
  type TabSet,
} from '$lib/layout/tabs';

export interface PanelLayout {
  /** The project section's view. */
  projectView: ProjectView;
  chatFolded: boolean;
  projectFolded: boolean;
  /** The chat section's share of the panel's height while both sections are open. */
  chatShare: number;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

const SETS = 'dardanus.layout.tabs.';
const PANELS = 'dardanus.layout.panel.';
const BOTTOM = 'dardanus.layout.bottom.';
const WIDTH = 'dardanus.layout.panelWidth';

export const PANEL_WIDTH = { min: 280, max: 560, default: 340 } as const;
export const CHAT_SHARE = { min: 0.15, max: 0.85, default: 0.4 } as const;
export const DEFAULT_PANEL: PanelLayout = {
  projectView: 'files',
  chatFolded: false,
  projectFolded: false,
  chatShare: CHAT_SHARE.default,
};
const EMPTY: TabSet = emptySet();

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export class LayoutStore {
  /** The project whose tab set shows ('' while no project is in view). */
  key = $state('');
  sets = $state<Record<string, TabSet>>({});
  panels = $state<Record<string, PanelLayout>>({});
  bottomHeights = $state<Record<string, number>>({});
  panelWidth = $state<number>(PANEL_WIDTH.default);
  /** The bottom panel fills the centre (its Maximize). */
  bottomMaximized = $state(false);
  #storage: Store | null;

  constructor(storage: Store | null = LayoutStore.#defaultStorage()) {
    this.#storage = storage;
    const width = Number(this.#read(WIDTH));
    if (width > 0) this.panelWidth = clamp(width, PANEL_WIDTH.min, PANEL_WIDTH.max);
  }

  static #defaultStorage(): Store | null {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  }

  #read(key: string): string | null {
    try {
      return this.#storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  #write(key: string, value: unknown): void {
    try {
      this.#storage?.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    } catch {
      // No storage (private window, tests): the layout lasts for this run.
    }
  }

  #json(key: string): unknown {
    const raw = this.#read(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  /** Shows the tab set of `projectId`, read from storage the first time. */
  use(projectId: string | null): void {
    const key = projectId ?? '';
    if (!(key in this.sets)) this.sets[key] = key ? restoreSet(this.#json(SETS + key)) : emptySet();
    if (!(key in this.panels)) {
      const raw = (key ? this.#json(PANELS + key) : null) as Partial<PanelLayout> | null;
      this.panels[key] = {
        projectView: raw?.projectView ?? DEFAULT_PANEL.projectView,
        chatFolded: raw?.chatFolded === true,
        projectFolded: raw?.projectFolded === true,
        chatShare: clamp(Number(raw?.chatShare) || CHAT_SHARE.default, CHAT_SHARE.min, CHAT_SHARE.max),
      };
    }
    if (!(key in this.bottomHeights)) {
      const height = Number(key ? this.#read(BOTTOM + key) : null);
      this.bottomHeights[key] = height > 0 ? height : 0;
    }
    this.key = key;
  }

  /** The tab set on screen. */
  get set(): TabSet {
    return this.sets[this.key] ?? EMPTY;
  }

  get active(): TabRef {
    const set = this.set;
    return set.tabs.find((t) => t.id === set.active) ?? (set.tabs[0] as TabRef);
  }

  /** The chat the pinned chat tab follows (the sidebar's last pick in this project). */
  get pinnedChat(): string | null {
    return this.set.tabs[0]?.chatId ?? null;
  }

  #update(change: (set: TabSet) => TabSet): void {
    const next = change(this.set);
    const before = this.set;
    if (next === before) return;
    this.sets[this.key] = next;
    if (this.key) this.#write(SETS + this.key, storable($state.snapshot(next) as TabSet));
    if (!this.onRemoved) return;
    const gone = before.tabs.filter((t) => !next.tabs.some((x) => x.id === t.id));
    if (gone.length) this.onRemoved(gone);
  }

  /** W4-08b: hears the tabs that left a set, however they left (their pages end). */
  onRemoved: ((tabs: readonly TabRef[]) => void) | null = null;

  open(tab: TabRef, options?: OpenOptions): void {
    this.#update((s) => openTab(s, tab, options));
  }
  activate(id: string): void {
    this.#update((s) => activate(s, id));
  }

  /**
   * W3-14: the open files' guard. `hold` returns the tabs that stay open for now (unsaved
   * files: saved first, or the user is asked); `closed` hears the tabs that went.
   */
  closeHooks: {
    hold(tabs: readonly TabRef[]): readonly string[];
    closed(tabs: readonly TabRef[]): void;
  } | null = null;

  /** Closes what `change` closes, minus the tabs the guard holds back. */
  #close(change: (set: TabSet) => TabSet, force = false): void {
    const before = this.set;
    const after = change(before);
    if (after === before) return;
    const gone = before.tabs.filter((t) => !after.tabs.some((x) => x.id === t.id));
    const held = force || !this.closeHooks ? [] : this.closeHooks.hold(gone);
    if (held.length === 0) this.#update(() => after);
    else
      this.#update((s) =>
        closeTabs(
          s,
          gone.filter((t) => !held.includes(t.id)).map((t) => t.id),
        ),
      );
    const closed = gone.filter((t) => !held.includes(t.id));
    if (closed.length) this.closeHooks?.closed(closed);
  }

  close(id: string): void {
    this.#close((s) => closeTab(s, id));
  }
  closeOthers(id: string): void {
    this.#close((s) => closeOthers(s, id));
  }
  closeToRight(id: string): void {
    this.#close((s) => closeToRight(s, id));
  }
  /** Closes tabs without asking (their files were saved, or the user discarded them). */
  forceClose(ids: readonly string[]): void {
    this.#close((s) => closeTabs(s, ids), true);
  }
  /** Points a tab at a renamed or moved file (its id follows the new path). */
  retarget(id: string, next: TabRef): void {
    this.#update((s) => retargetTab(s, id, next));
  }
  keep(id: string): void {
    this.#update((s) => keepTab(s, id));
  }
  reopen(): void {
    this.#update(reopenClosed);
  }
  move(id: string, index: number): void {
    this.#update((s) => moveTab(s, id, index));
  }
  /** The sets whose strip holds tab `id` (a page's tab stays with its project). */
  holds(id: string): boolean {
    return Object.values(this.sets).some((s) => s.tabs.some((t) => t.id === id));
  }
  patch(id: string, patch: Partial<Pick<TabRef, 'title' | 'line'>>): void {
    this.#update((s) => patchTab(s, id, patch));
  }
  /** The tab `step` away (Ctrl+Tab in most-recent order, Ctrl+PageDown in strip order). */
  cycle(step: 1 | -1, order: 'recent' | 'strip'): void {
    this.#update((s) => activate(s, neighbour(s, step, order)));
  }

  /**
   * The sidebar picked `chatId` (null: the home composer). A kept chat tab of it comes to
   * the front; otherwise the pinned chat tab follows it and comes to the front.
   */
  followChat(chatId: string | null): void {
    this.#update((s) => {
      const kept = chatId
        ? s.tabs.find((t) => t.kind === 'chat' && t.id !== CHAT_TAB && t.chatId === chatId)
        : null;
      if (kept) return s.active === kept.id ? s : activate(s, kept.id);
      const pinned = s.tabs[0];
      const same = pinned?.chatId === chatId;
      const tabs = same ? s.tabs : s.tabs.map((t, i) => (i === 0 ? { ...t, chatId } : t));
      const next = same ? s : { ...s, tabs };
      return next.active === CHAT_TAB ? next : activate(next, CHAT_TAB);
    });
  }

  /** Keeps `chatId` as a chat tab of its own (the sidebar's "Open in a new tab"). */
  openChatTab(chatId: string): void {
    if (this.pinnedChat === chatId) return this.activate(CHAT_TAB);
    this.open({ id: `chat:${chatId}`, kind: 'chat', title: '', chatId }, { keep: true });
  }

  /** The chat a chat tab shows: a kept tab's own, the pinned tab's followed chat. */
  chatOf(tab: TabRef): string | null {
    if (tab.kind !== 'chat') return null;
    return tab.id === CHAT_TAB ? this.pinnedChat : (tab.chatId ?? null);
  }

  get panel(): PanelLayout {
    return this.panels[this.key] ?? DEFAULT_PANEL;
  }

  patchPanel(patch: Partial<PanelLayout>): void {
    const next = { ...this.panel, ...patch };
    next.chatShare = clamp(next.chatShare, CHAT_SHARE.min, CHAT_SHARE.max);
    this.panels[this.key] = next;
    if (this.key) this.#write(PANELS + this.key, next);
  }

  setPanelWidth(width: number, save = true): void {
    this.panelWidth = clamp(Math.round(width), PANEL_WIDTH.min, PANEL_WIDTH.max);
    if (save) this.#write(WIDTH, String(this.panelWidth));
  }

  /** The bottom panel's height in this project (0: the default). */
  get bottomHeight(): number {
    return this.bottomHeights[this.key] ?? 0;
  }

  setBottomHeight(height: number, save = true): void {
    this.bottomHeights[this.key] = Math.round(height);
    if (save && this.key) this.#write(BOTTOM + this.key, String(Math.round(height)));
  }
}
