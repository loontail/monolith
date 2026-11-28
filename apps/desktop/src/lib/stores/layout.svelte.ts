// The window's layout: the one tab strip, the side
// bar, the right panel, the terminal's height and the page beside the chat. A per-window
// convenience kept in the webview's storage as one record, never a setting and never sent
// anywhere. Opening a tab never writes to a chat (hard constraint 4).
//
// Nothing loads before its tab shows: a restored strip is only names until a tab is activated.

import { besideState } from '$lib/browser/split';
import type { ProjectId, WorktreeId, WsScope } from '$lib/ipc/bindings';
import {
  activate,
  closable,
  closeOthers,
  closeTabs,
  closeToRight,
  docId,
  dropChat,
  dropProject,
  emptyStrip,
  forgetClosed,
  gitId,
  hasPanels,
  keepTab,
  makeRoom,
  moveTab,
  neighbour,
  openTab,
  patchTab,
  reopenClosed,
  restore,
  retargetTab,
  showChat,
  showTemp,
  storable,
  strangers,
  tabsOf,
  tabsOfProject,
  untitledId,
  type CloseOptions,
  type OpenOptions,
  type Strip,
  type TabRef,
} from '$lib/layout/strip';
import type { SessionId } from '$lib/runtime/types';
import type { Lists } from './app.svelte';

/** The right panel's views (components/shell/registry.ts `PANELS`), in the order of their buttons. */
export const PANEL_IDS = ['agents', 'changes', 'files', 'context'] as const;
export type PanelId = (typeof PANEL_IDS)[number];

/** What a panel is asked to show as it opens; each panel reads its own part. */
export interface PanelFocus {
  /** Files: find this text in the project's files, in `include` only, with Replace. */
  find?: string;
  include?: string;
  replace?: boolean;
  /** Files: the list it shows. */
  list?: 'tree' | 'problems' | 'references';
  /** Context: its tab, and one thing in it (`server:<name>`, `skill:<name>`, `hook:<id>`...). */
  tab?: ContextTab;
  item?: string;
}

export type ContextTab = 'loaded' | 'usage' | 'log';
/** The Context panel's remembered tab and open groups. */
export interface ContextLayout {
  tab: ContextTab;
  open: readonly string[];
}

export const PANEL_WIDTH = { min: 340, max: 640, default: 392 } as const;
export const TERMINAL_HEIGHT = { min: 120, default: 210 } as const;
/** The terminal panel takes at most this share of the centre's height. */
export const TERMINAL_SHARE = 0.6;
export const DEFAULT_CONTEXT: ContextLayout = { tab: 'loaded', open: ['mcp', 'skills', 'hooks'] };

/** The least and most width of a part of a view, and the one a double click on its edge puts back. */
export interface PaneBounds {
  readonly min: number;
  readonly max: number;
  readonly default: number;
}

/**
 * The parts of views whose edge the user moves: the Git tab's refs and its commit column, the menu of
 * Settings and the list of its pages that have one, a preview's tree or contents, the Hex viewer's
 * facts, the two sides of Compare and of a split diff, a notebook's HTML output and the chat beside a
 * page. A part never moved has no width here and takes the one its view gives it.
 */
export const PANES = {
  gitRefs: { min: 160, max: 480, default: 228 },
  gitColumn: { min: 280, max: 720, default: 364 },
  settingsMenu: { min: 168, max: 320, default: 216 },
  settingsList: { min: 168, max: 360, default: 224 },
  previewSide: { min: 160, max: 520, default: 220 },
  // A 64-bit number's 20 digits and their label need its own width, in the large text too.
  hexSide: { min: 256, max: 480, default: 256 },
  // Not a width: the disk's share of Compare, per mille.
  compareSplit: { min: 200, max: 800, default: 500 },
  // The old side's share of a split diff in the Git tab, per mille.
  diffSplit: { min: 200, max: 800, default: 500 },
  // Not a width either: the HTML output's share of a notebook's height, per mille.
  notebookHtml: { min: 200, max: 800, default: 450 },
  // The chat's share of the content beside a page, per mille; its own is CHAT_SHARE's.
  chatBeside: { min: 250, max: 750, default: 420 },
} as const satisfies Record<string, PaneBounds>;
export type PaneId = keyof typeof PANES;
const PANE_IDS = Object.keys(PANES) as PaneId[];

/** The one record. */
export const LAYOUT_KEY = 'monolith.layout';
/** Changes are written together this long after the last one. */
export const SAVE_MS = 200;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const CONTEXT_TABS: readonly ContextTab[] = ['loaded', 'usage', 'log'];

/** A height the terminal panel may take under a centre `centre` tall. */
export function clampTerminal(height: number, centre: number): number {
  const max = Math.max(TERMINAL_HEIGHT.min, Math.floor(centre * TERMINAL_SHARE));
  return Math.round(
    clamp(Number.isFinite(height) ? height : TERMINAL_HEIGHT.default, TERMINAL_HEIGHT.min, max),
  );
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export interface LayoutDeps {
  storage: Store | null;
  /** A chat's project. */
  chatProject(id: SessionId): ProjectId | null;
  /** A Monolith worktree's project. */
  worktreeProject(id: WorktreeId): ProjectId | null;
  /** The project New chat starts a chat in. */
  composerProject(): ProjectId | null;
  /** New chat was asked for in this project. */
  presetProject(id: ProjectId): void;
  /** The project is one of the app's. */
  hasProject(id: ProjectId): boolean;
}

/** A tab to open: its project is the one its target belongs to when it is not named. */
export type TabInput = Omit<TabRef, 'projectId'> & { projectId?: ProjectId | null };

type Raw = Record<string, unknown>;

export class LayoutStore {
  #strip = $state.raw<Strip>(emptyStrip());
  sideBar = $state(true);
  /** The open panel; it stays while a tab without panels shows. */
  panel = $state<PanelId | null>(null);
  /** The panel Ctrl+Alt+B opens again. */
  lastPanel = $state<PanelId>('agents');
  panelWidth = $state<number>(PANEL_WIDTH.default);
  /** Never remembered: shells do not survive a restart, so it is hidden at every start. */
  terminalOpen = $state(false);
  terminalHeight = $state<number>(TERMINAL_HEIGHT.default);
  /** "Beside the chat" is wanted; it shows on a browser tab (`beside`). */
  split = $state(false);
  context = $state.raw<ContextLayout>(DEFAULT_CONTEXT);
  /** The widths the user gave the parts of views. */
  panes = $state.raw<Partial<Record<PaneId, number>>>({});
  /** The content column's width: the centre reports it; until then nothing shows beside. */
  contentWidth = $state(0);

  #lastProject = $state<ProjectId | null>(null);
  #chatProject: { id: SessionId; project: ProjectId } | null = null;
  #focus = $state.raw<{ panel: PanelId; focus: PanelFocus } | null>(null);
  #restored = $state(false);
  /** Removed projects with tabs that were asked about and are still there. */
  #held: readonly ProjectId[] = [];
  #timer: ReturnType<typeof setTimeout> | null = null;
  readonly #deps: LayoutDeps;

  constructor(deps: Partial<LayoutDeps> = {}) {
    this.#deps = {
      storage: deps.storage === undefined ? LayoutStore.#defaultStorage() : deps.storage,
      chatProject: deps.chatProject ?? (() => null),
      worktreeProject: deps.worktreeProject ?? (() => null),
      composerProject: deps.composerProject ?? (() => null),
      presetProject: deps.presetProject ?? (() => {}),
      hasProject: deps.hasProject ?? (() => true),
    };
    this.#readPlaces(this.#record());
  }

  static #defaultStorage(): Store | null {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  }

  // ---- The strip ----

  /** The stored tabs are in the strip: from here on it may be written. */
  get restored(): boolean {
    return this.#restored;
  }

  readonly tabs: readonly TabRef[] = $derived.by(() =>
    tabsOf(this.#strip, {
      chat: this.chatId === null ? null : this.projectOfChat(this.chatId),
      composer: this.#deps.composerProject(),
    }),
  );

  readonly active: TabRef = $derived.by(
    () => this.tabs.find((t) => t.id === this.#strip.active) ?? (this.tabs[0] as TabRef),
  );

  /** The chat of the first tab, whatever tab shows. */
  get chatId(): SessionId | null {
    return this.#strip.chatId;
  }

  /** The tabs by recency, the one on screen first. */
  get recent(): readonly string[] {
    return this.#strip.recent;
  }

  /** The closed tabs Ctrl+Shift+T brings back, the last one first. */
  get closed(): readonly TabRef[] {
    return this.#strip.closed;
  }

  /** A browser tab shows with the chat beside it. */
  get beside(): boolean {
    return (
      besideState({
        kind: this.active.kind,
        split: this.split,
        chatOpen: this.chatId !== null,
        width: this.contentWidth,
      }) === 'on'
    );
  }

  /** The chat the user looks at: its tab shows, or it stands beside a page. */
  get chatOnScreen(): SessionId | null {
    return this.active.kind === 'chat' || this.beside ? this.chatId : null;
  }

  /** A chat's project, also of the open one while it just started and is not listed yet. */
  projectOfChat(id: SessionId): ProjectId | null {
    return this.#deps.chatProject(id) ?? (this.#chatProject?.id === id ? this.#chatProject.project : null);
  }

  /** The project whose folders a scope's roots are. */
  projectOfScope(scope: WsScope): ProjectId | null {
    if (scope.kind === 'project') return scope.id;
    return scope.kind === 'chat' ? this.projectOfChat(scope.id) : this.#deps.worktreeProject(scope.id);
  }

  /**
   * The project in view: the active tab's, else the last one that had one. Finding a
   * file, Git, the + menu, the Changes and Files panels and new terminals work in it.
   */
  get projectId(): ProjectId | null {
    const own = this.active.projectId;
    if (own !== null) return own;
    return this.#lastProject !== null && this.#deps.hasProject(this.#lastProject) ? this.#lastProject : null;
  }

  /** `renamed`: a tab that only takes another id. */
  #update(change: (s: Strip) => Strip, renamed?: string): void {
    const before = this.#strip;
    const next = change(before);
    if (next === before) return;
    // The tab that is left is the last one that had a project, if it has one.
    const own = this.active.projectId;
    if (own !== null) this.#lastProject = own;
    this.#strip = next;
    this.#save();
    const gone = before.open.filter((t) => t.id !== renamed && !next.open.some((x) => x.id === t.id));
    if (gone.length === 0) return;
    this.closeHooks?.closed(gone);
    this.onRemoved?.(gone);
  }

  /** Hears the tabs that left the strip, however they left (their pages end). */
  onRemoved: ((tabs: readonly TabRef[]) => void) | null = null;

  /**
   * The open files' guard. `hold` returns the tabs that stay open for now (unsaved files: saved
   * first, or the user is asked); `closed` hears the tabs that left the strip, however they left;
   * `dirty` says which tabs never close by themselves.
   */
  closeHooks: {
    hold(tabs: readonly TabRef[]): readonly string[];
    closed(tabs: readonly TabRef[]): void;
    dirty?(id: string): boolean;
  } | null = null;

  /** Closes what `change` closes, minus the tabs the guard holds back. */
  #close(change: (s: Strip) => Strip, force = false): void {
    const before = this.#strip;
    const after = change(before);
    if (after === before) return;
    const gone = before.open.filter((t) => !after.open.some((x) => x.id === t.id));
    const held = force || gone.length === 0 ? [] : (this.closeHooks?.hold(gone) ?? []);
    if (held.length === 0) this.#update(() => after);
    else {
      const ids = gone.map((t) => t.id).filter((id) => !held.includes(id));
      // A temporary tab that would have gone still goes.
      if (before.temp !== null && after.temp === null) ids.push(before.temp);
      this.#update((s) => closeTabs(s, ids));
    }
    // What waited for the user's answer may belong to a project that is gone by now.
    if (this.#restored)
      this.#update((s) => forgetClosed(s, (t) => t.projectId === null || this.#deps.hasProject(t.projectId)));
  }

  /**
   * Past the most tabs the least recent files close; never one with unsaved edits, nor the one
   * that was just opened.
   */
  #makeRoom(opened: string | null, options: CloseOptions = {}): void {
    const dirty = (id: string) => this.closeHooks?.dirty?.(id) ?? false;
    this.#close((s) => makeRoom(s, (id) => id === opened || dirty(id), options));
  }

  /** A chat opens in the first tab and comes on screen; beside a page the page keeps its tab. */
  showChat(id: SessionId, projectId: ProjectId | null = null): void {
    if (projectId !== null) this.#chatProject = { id, project: projectId };
    this.#update((s) => showChat(s, id, { stay: this.beside }));
  }

  /** New chat comes on screen, in `projectId` when given. */
  showNew(projectId?: ProjectId | null): void {
    if (projectId) this.#deps.presetProject(projectId);
    this.#update((s) => showTemp(s, 'new'));
  }

  showInbox(): void {
    this.#update((s) => showTemp(s, 'inbox'));
  }

  open(tab: TabInput, options?: OpenOptions): void {
    const scope = tab.target?.scope;
    const own = scope === undefined ? null : this.projectOfScope(scope);
    const ref: TabRef = { ...tab, projectId: tab.projectId === undefined ? own : tab.projectId };
    // The preview that would give way has unsaved edits: it is kept, and the new one comes beside it.
    const preview = this.#strip.open.find((t) => t.preview && t.id !== ref.id);
    if (preview && (this.closeHooks?.dirty?.(preview.id) ?? false)) this.keep(preview.id);
    this.#update((s) => openTab(s, ref, options));
    this.#makeRoom(ref.id);
  }

  activate(id: string): void {
    this.#update((s) => activate(s, id));
  }

  /** The tab has a close mark. */
  closable(id: string): boolean {
    return closable(this.#strip, id);
  }

  close(id: string): void {
    this.#close((s) => closeTabs(s, [id]));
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
  /** Ctrl+Shift+T. What gives way to it comes back last, so the key goes on through the list. */
  reopen(): void {
    const [tab] = this.#strip.closed;
    if (!tab) return;
    this.#update(reopenClosed);
    this.#makeRoom(tab.id, { last: true });
  }
  keep(id: string): void {
    this.#update((s) => keepTab(s, id));
  }
  move(id: string, index: number): void {
    this.#update((s) => moveTab(s, id, index));
  }
  patch(id: string, patch: Partial<Pick<TabRef, 'title' | 'reveal' | 'mode'>>): void {
    this.#update((s) => patchTab(s, id, patch));
  }
  /** Points a tab at a renamed or moved file (its id follows the new path). */
  retarget(id: string, next: TabInput): void {
    const tab = this.#strip.open.find((t) => t.id === id);
    if (tab) this.#update((s) => retargetTab(s, id, { ...next, projectId: tab.projectId }), id);
  }
  /** The tab `step` away (Ctrl+Tab by recency, Ctrl+PageDown by place). */
  cycle(step: 1 | -1, order: 'recent' | 'strip'): void {
    this.#update((s) => activate(s, neighbour(s, step, order)));
  }
  /** The nth tab, 1-based. */
  goTo(n: number): void {
    const tab = this.tabs[n - 1];
    if (tab) this.activate(tab.id);
  }

  /** The most recent tab of another kind than the active one's: where a toggle goes back to. */
  #recentOther(): string | null {
    const kind = this.active.kind;
    return this.#strip.recent.find((id) => this.tabs.some((t) => t.id === id && t.kind !== kind)) ?? null;
  }

  /** The project's Git tab: opened, or shown. */
  openGit(projectId: ProjectId): void {
    this.open({ id: gitId(projectId), kind: 'git', title: '', projectId }, { keep: true });
  }

  /** Ctrl+Shift+G: the project's Git tab, and from a Git tab back. */
  toggleGit(projectId: ProjectId): void {
    const back = this.active.kind === 'git' ? this.#recentOther() : null;
    if (back !== null) this.activate(back);
    else this.openGit(projectId);
  }

  /** Ctrl+Shift+B: the browser tab used last, or a new one (`open`); from a page back. */
  toggleBrowser(open: () => void): void {
    const inBrowser = this.active.kind === 'browser';
    const to = inBrowser
      ? this.#recentOther()
      : this.#strip.recent.find((id) => this.tabs.some((t) => t.id === id && t.kind === 'browser'));
    if (to) this.activate(to);
    else if (!inBrowser) open();
  }

  /** An unsaved new file of the project: its tab, as it is opened. */
  openUntitled(projectId: ProjectId, name = '', o: { background?: boolean } = {}): TabRef {
    const numbers = [...this.#strip.open, ...this.#strip.closed].map((t) => t.untitled ?? 0);
    const n = Math.max(0, ...numbers) + 1;
    const tab: TabRef = { id: untitledId(n), kind: 'file', title: name, projectId, untitled: n };
    this.open(tab, { keep: true, background: o.background });
    return this.#strip.open.find((t) => t.id === tab.id) ?? tab;
  }

  /** A read-only document of a chat, such as its plan. */
  openDoc(chatId: SessionId, name: string, title: string): void {
    const projectId = this.projectOfChat(chatId);
    this.open({ id: docId(chatId, name), kind: 'doc', title, chatId, projectId }, { keep: true });
  }

  /** The chat is gone or archived: the strip starts with New chat, its documents close. */
  dropChat(id: SessionId): void {
    this.#update((s) => dropChat(s, id));
  }

  /** The project is gone: its tabs close through the guard (unsaved edits ask first). */
  dropProject(id: ProjectId): void {
    const tabs = tabsOfProject(this.#strip, id);
    if (tabs.length === 0 && !this.#strip.closed.some((t) => t.projectId === id)) return;
    this.#close((s) =>
      closeTabs(
        s,
        tabs.map((t) => t.id),
      ),
    );
    // Those the guard let go are gone for good.
    const left = tabsOfProject(this.#strip, id).map((t) => t.id);
    this.#update((s) =>
      left.length === 0 ? dropProject(s, id) : { ...s, closed: s.closed.filter((t) => t.projectId !== id) },
    );
  }

  // ---- The right panel ----

  /** The panel that shows: the open one, beside a tab that has panels. */
  get panelShown(): PanelId | null {
    return hasPanels(this.active.kind) && !this.beside ? this.panel : null;
  }

  #setPanel(id: PanelId | null): void {
    this.panel = id;
    if (id !== null) this.lastPanel = id;
    this.#save();
  }

  /** A click on a panel's button: opens it, switches to it, or closes it. */
  togglePanel(id: PanelId): void {
    this.#setPanel(this.panel === id ? null : id);
  }

  /** Ctrl+Alt+B: closes the panel, or opens the last one; nothing beside a tab without panels. */
  toggleLastPanel(): void {
    if (hasPanels(this.active.kind)) this.#setPanel(this.panel === null ? this.lastPanel : null);
  }

  /**
   * A command opens a panel. From a tab without panels the most recent tab that has them (a
   * chat always does) comes on screen first.
   */
  openPanel(id: PanelId, focus: PanelFocus = {}): void {
    if (!hasPanels(this.active.kind)) {
      const at = this.#strip.recent.find((x) => this.tabs.some((t) => t.id === x && hasPanels(t.kind)));
      // Without any, the panel waits for the first one.
      if (at !== undefined) this.activate(at);
    }
    this.#setPanel(id);
    if (id === 'context' && focus.tab) this.setContext({ tab: focus.tab });
    this.#focus = Object.keys(focus).length > 0 ? { panel: id, focus } : null;
  }

  closePanel(): void {
    this.#setPanel(null);
  }

  /** What the panel was asked to show; a view takes it once, as it acts on it. */
  panelFocus(id: PanelId): PanelFocus | null {
    return this.#focus?.panel === id ? this.#focus.focus : null;
  }
  takePanelFocus(id: PanelId): PanelFocus | null {
    const focus = this.panelFocus(id);
    if (focus) this.#focus = null;
    return focus;
  }

  setPanelWidth(width: number, save = true): void {
    this.panelWidth = clamp(Math.round(width), PANEL_WIDTH.min, PANEL_WIDTH.max);
    if (save) this.#save();
  }

  /** The width the user gave a part of a view; null: never moved, or put back. */
  paneWidth(id: PaneId): number | null {
    return this.panes[id] ?? null;
  }

  /** Within its bounds; null: the width its view gives it again. */
  setPaneWidth(id: PaneId, width: number | null, save = true): void {
    const { min, max } = PANES[id];
    const others = Object.entries(this.panes).filter(([key]) => key !== id);
    this.panes = Object.fromEntries(
      width === null || !Number.isFinite(width)
        ? others
        : [...others, [id, clamp(Math.round(width), min, max)]],
    );
    if (save) this.#save();
  }

  setContext(patch: Partial<ContextLayout>): void {
    this.context = { ...this.context, ...patch };
    this.#save();
  }

  // ---- The other places ----

  setSideBar(shown: boolean): void {
    this.sideBar = shown;
    this.#save();
  }

  setTerminal(shown: boolean): void {
    this.terminalOpen = shown;
  }

  toggleTerminal(): void {
    this.setTerminal(!this.terminalOpen);
  }

  setTerminalHeight(height: number, save = true): void {
    this.terminalHeight = Math.max(TERMINAL_HEIGHT.min, Math.round(height));
    if (save) this.#save();
  }

  setSplit(on: boolean): void {
    this.split = on;
    this.#save();
  }

  // ---- Storage ----

  #record(): Raw | null {
    try {
      const value: unknown = JSON.parse(this.#deps.storage?.getItem(LAYOUT_KEY) ?? 'null');
      const record = value as Raw | null;
      return record !== null && typeof record === 'object' && !Array.isArray(record) ? record : null;
    } catch {
      return null;
    }
  }

  /** Everything but the tabs, which wait for the app's chats and projects. */
  #readPlaces(raw: Raw | null): void {
    if (!raw) return;
    const size = (value: unknown): number | null =>
      typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
    const id = (value: unknown) => PANEL_IDS.find((p) => p === value) ?? null;
    if (typeof raw.sideBar === 'boolean') this.sideBar = raw.sideBar;
    this.panel = id(raw.panel);
    this.lastPanel = id(raw.lastPanel) ?? this.lastPanel;
    const width = size(raw.panelWidth);
    if (width !== null) this.panelWidth = clamp(width, PANEL_WIDTH.min, PANEL_WIDTH.max);
    const height = size(raw.terminalHeight);
    if (height !== null) this.terminalHeight = Math.max(TERMINAL_HEIGHT.min, height);
    const panes = raw.panes as Raw | null | undefined;
    if (panes && typeof panes === 'object' && !Array.isArray(panes)) {
      const kept: Partial<Record<PaneId, number>> = {};
      for (const id of PANE_IDS) {
        const width = size(panes[id]);
        if (width !== null) kept[id] = clamp(Math.round(width), PANES[id].min, PANES[id].max);
      }
      this.panes = kept;
    }
    this.split = raw.split === true;
    if (typeof raw.projectId === 'string') this.#lastProject = raw.projectId;
    const context = raw.context as Raw | null | undefined;
    if (context && typeof context === 'object') {
      const tab = CONTEXT_TABS.find((x) => x === context.tab) ?? DEFAULT_CONTEXT.tab;
      const open = Array.isArray(context.open)
        ? context.open.filter((x): x is string => typeof x === 'string' && x.length <= 40).slice(0, 20)
        : DEFAULT_CONTEXT.open;
      this.context = { tab, open };
    }
  }

  /**
   * The app's chats and projects, whenever they change. The first time the tabs come back as they
   * were left; from then on what is gone leaves the window: a chat, its documents, a project's
   * tabs (unsaved edits ask, once).
   */
  follow(lists: Lists): void {
    this.restore(lists);
    const gone = strangers(this.#strip, {
      chats: lists.sessions.map((c) => c.session.id),
      projects: lists.projects.map((p) => p.id),
    });
    for (const id of gone.chats) this.dropChat(id);
    const asked = this.#held;
    this.#held = gone.projects;
    for (const id of gone.projects) if (!asked.includes(id)) this.dropProject(id);
  }

  /**
   * After the app has loaded: the tabs as they were left, without those of projects and chats
   * that are gone. What opened meanwhile stays open.
   */
  restore(lists: Lists): void {
    if (this.#restored) return;
    this.#restored = true;
    const known = {
      chats: lists.sessions.filter((c) => !c.session.archived).map((c) => c.session.id),
      projects: lists.projects.map((p) => p.id),
    };
    const early = this.#strip;
    let strip = restore(this.#record(), known);
    for (const tab of early.open) strip = openTab(strip, tab, { keep: !tab.preview, background: true });
    if (early.chatId !== null) strip = showChat(strip, early.chatId, { stay: true });
    // Where the user is already wins over where they were.
    const untouched =
      early.chatId === null &&
      early.open.length === 0 &&
      early.temp === null &&
      early.active === emptyStrip().active;
    if (!untouched) strip = early.temp ? showTemp(strip, early.temp) : activate(strip, early.active);
    this.#strip = strip;
    this.#makeRoom(null, { last: true });
    this.#save();
  }

  /** The window as at the first start, and nothing of it stored (the dev mocks' worlds). */
  forget(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#restored = false;
    this.#held = [];
    this.#strip = emptyStrip();
    this.#lastProject = null;
    this.#chatProject = null;
    this.#focus = null;
    this.sideBar = true;
    this.panel = null;
    this.lastPanel = 'agents';
    this.panelWidth = PANEL_WIDTH.default;
    this.terminalOpen = false;
    this.terminalHeight = TERMINAL_HEIGHT.default;
    this.panes = {};
    this.split = false;
    this.context = DEFAULT_CONTEXT;
    try {
      this.#deps.storage?.setItem(LAYOUT_KEY, 'null');
    } catch {
      // No storage: nothing was kept.
    }
  }

  #save(): void {
    if (!this.#restored || this.#timer !== null) return;
    this.#timer = setTimeout(() => this.flush(), SAVE_MS);
  }

  /** Writes what has not been written yet (the page goes away). */
  flush(): void {
    if (this.#timer === null) return;
    clearTimeout(this.#timer);
    this.#timer = null;
    const record = {
      ...storable(this.#strip),
      projectId: this.projectId,
      sideBar: this.sideBar,
      panel: this.panel,
      lastPanel: this.lastPanel,
      panelWidth: this.panelWidth,
      terminalHeight: this.terminalHeight,
      panes: this.panes,
      split: this.split,
      context: this.context,
    };
    try {
      this.#deps.storage?.setItem(LAYOUT_KEY, JSON.stringify(record));
    } catch {
      // No storage (private window, tests): the layout lasts for this run.
    }
  }
}
