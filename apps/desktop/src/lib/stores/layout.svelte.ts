// The window's layout: the tab strip with every
// project's own set of tabs, the side bar, the right panel, the terminal's height and the page
// beside the chat. A per-window convenience kept in the webview's storage as one record, never a
// setting and never sent anywhere. Opening a tab never writes to a chat (hard constraint 4).
//
// Nothing loads before its tab shows: a restored strip is only names until a tab is activated.

import { besideState } from '$lib/browser/split';
import type { ContextPage } from '$lib/context/pages';
import type { ProjectId, WorktreeId, WsScope } from '$lib/ipc/bindings';
import {
  allTabs,
  changeSet,
  chatBefore,
  closedIds,
  emptySets,
  everySet,
  goneTabs,
  leaveChatSet,
  mergeSets,
  restoreSets,
  retireSet,
  SETS_KEY,
  setOf,
  setsOf,
  showChatSet,
  showNewSet,
  showSet,
  storableSets,
  strangersOfSets,
  withShown,
  type TabSets,
} from '$lib/layout/sets';
import {
  activate,
  CHAT_TAB,
  closable,
  closeOthers,
  closeSaved,
  closeTabs,
  closeToRight,
  docId,
  dropProject,
  forgetClosed,
  gitId,
  hasPanels,
  makeRoom,
  moveTab,
  neighbour,
  NEW_TAB,
  openTab,
  patchTab,
  reopenClosed,
  retargetTab,
  showHead,
  showTemp,
  tabsOf,
  tabsOfProject,
  untitledId,
  type CloseOptions,
  type OpenOptions,
  type Strip,
  type TabKind,
  type TabRef,
} from '$lib/layout/strip';
import { ISLAND_GAP } from '$lib/layout/island.svelte';
import type { SessionId } from '$lib/runtime/types';
import type { Lists } from './app.svelte';

/**
 * The right column's standard panes (components/shell/registry.ts `PANELS`), in the order of their
 * buttons: the same buttons in the same places beside every tab that has the column.
 */
export const PANEL_IDS = ['agents', 'changes', 'files', 'context'] as const;
export type PanelId = (typeof PANEL_IDS)[number];

/**
 * The panes a kind of tab adds to the column (registry `EXTRAS`), their buttons a group of their own
 * before the standard ones: Git's Commit details, what the graph selects.
 */
export const EXTRA_IDS = ['commit'] as const;
export type ExtraId = (typeof EXTRA_IDS)[number];
/** Any pane the column shows. */
export type ColumnId = PanelId | ExtraId;
export const EXTRAS_OF: Partial<Record<TabKind, readonly ExtraId[]>> = { git: ['commit'] };
const isExtra = (id: ColumnId): id is ExtraId => (EXTRA_IDS as readonly ColumnId[]).includes(id);
const columnId = (value: unknown): ColumnId | null =>
  PANEL_IDS.find((p) => p === value) ?? EXTRA_IDS.find((p) => p === value) ?? null;

/**
 * Whose record the column shows: a chat's tabs (a chat, a file or a document with a chat at the
 * head), New chat's, or Git's. Each keeps its own pane; none changes another's.
 */
export type ColumnPlace = 'chat' | 'new' | 'git';

/** The panels about a chat. New chat has no chat yet: while it is the head only the project's show. */
const CHAT_PANELS: ReadonlySet<PanelId> = new Set(['agents', 'context']);
/** The project's panels, the ones beside New chat. */
export type ProjectPanelId = Exclude<PanelId, 'agents' | 'context'>;
const isProjectPanel = (id: PanelId): id is ProjectPanelId => !CHAT_PANELS.has(id);

/**
 * The panel beside New chat, apart from the chats' one: Files at first, so that a project's files
 * are there before anything is written; what the user opens, switches to or closes there stays so.
 */
export interface NewPanel {
  id: ProjectPanelId;
  /**
   * Null: it shows by itself where it stands beside the page, never over it (a narrow window, where
   * the panel floats, shows its buttons only).
   */
  open: boolean | null;
}
export const DEFAULT_NEW_PANEL: NewPanel = { id: 'files', open: null };

/** The column beside every Git tab: Changes at first, open where it docks. */
export interface GitPanel {
  id: ColumnId;
  /** Null: open where the column docks, closed where it floats (a floating one closed comes back so). */
  open: boolean | null;
}
export const DEFAULT_GIT_PANEL: GitPanel = { id: 'changes', open: null };

/** What a panel is asked to show as it opens; each panel reads its own part. */
export interface PanelFocus {
  /** Files: find this text in the project's files, in `include` only, with Replace. */
  find?: string;
  include?: string;
  replace?: boolean;
  /** Files: the list it shows. */
  list?: 'tree' | 'problems' | 'references';
  /** Context: its page, and one thing in it (`server:<name>`, `skill:<name>`, `hook:<id>`...). */
  page?: ContextPage;
  item?: string;
}

/**
 * The Context panel's page and its open groups. The groups stay with the window; the page does
 * not: an open of the panel shows its home.
 */
export interface ContextLayout {
  page: ContextPage;
  open: readonly string[];
}

/** The column's dragged widths; `default` is what it takes by itself in a window up to 1960 px of content. */
export const PANEL_WIDTH = { min: 340, max: 640, default: 392 } as const;
/** The width the column takes by itself: this share of the content, within these bounds. */
const PANEL_AUTO = { share: 0.2, min: 392, max: 480 } as const;
/** Beside a docked column the view keeps a chat's least width, and the frame between them. */
const CENTRE_MIN = 360;
/**
 * Git's column docks while the content holds its least width, the frame and the graph's least width
 * beside it; under that it floats over the graph's right side.
 */
export const GIT_DOCKS_FROM = PANEL_WIDTH.min + ISLAND_GAP + CENTRE_MIN;
/**
 * The Git graph's least width beside the column floating open over the tab, which gives the column
 * its room: the graph's head of tools at their narrowest, a repository's picker among them, its
 * groups still 12 px apart.
 */
export const GIT_GRAPH_LEAST = 272;
export const TERMINAL_HEIGHT = { min: 120, default: 210 } as const;
/** The terminal panel takes at most this share of the centre's height. */
export const TERMINAL_SHARE = 0.6;
export const DEFAULT_CONTEXT: ContextLayout = { page: 'home', open: ['mcp', 'skills', 'hooks'] };

/** The least and most width of a part of a view, and the one a double click on its edge puts back. */
export interface PaneBounds {
  readonly min: number;
  readonly max: number;
  readonly default: number;
}

/**
 * The parts of views whose edge the user moves: the Git tab's refs, the menu of Settings and the list
 * of its pages that have one, a preview's tree or contents, the Hex viewer's facts, the two sides of
 * Compare and of a split diff, a notebook's HTML output and the chat beside a page. A part never
 * moved has no width here and takes the one its view gives it.
 */
export const PANES = {
  gitRefs: { min: 160, max: 480, default: 228 },
  settingsMenu: { min: 168, max: 320, default: 216 },
  settingsList: { min: 168, max: 360, default: 224 },
  previewSide: { min: 160, max: 520, default: 220 },
  // A 64-bit number's 20 digits and their label need its own width, in the large text too.
  hexSide: { min: 256, max: 480, default: 256 },
  // Not a width: the disk's share of Compare, per mille.
  compareSplit: { min: 200, max: 800, default: 500 },
  // The old side's share of a split diff in the Git tab, per mille.
  diffSplit: { min: 200, max: 800, default: 500 },
  // The merge tool's: A's share of the width beside B, and the output's of the height, per mille.
  mergeSplit: { min: 200, max: 800, default: 500 },
  mergeOutput: { min: 200, max: 800, default: 450 },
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
  /** New chat shows in this project: its composer starts a chat there. */
  presetProject(id: ProjectId): void;
  /** The project is one of the app's. */
  hasProject(id: ProjectId): boolean;
}

/** A tab to open: its project is the one its target belongs to when it is not named. */
export type TabInput = Omit<TabRef, 'projectId'> & { projectId?: ProjectId | null };

type Raw = Record<string, unknown>;

export class LayoutStore {
  #sets = $state.raw<TabSets>(emptySets());
  /** The chat that was the head before New chat came on screen in this run (its view stays). */
  #left = $state<SessionId | null>(null);
  sideBar = $state(true);
  /** The panel open while a chat is the head; it stays while a tab without panels shows. */
  panel = $state<PanelId | null>(null);
  /** The panel Ctrl+Alt+B opens again there. */
  lastPanel = $state<PanelId>('agents');
  /** The panel while New chat is the head; the chats' one never changes with it. */
  newPanel = $state.raw<NewPanel>(DEFAULT_NEW_PANEL);
  /** The column beside Git tabs; neither of the others changes with it. */
  gitPanel = $state.raw<GitPanel>(DEFAULT_GIT_PANEL);
  /**
   * The window is under 1100 px (the shell says so): the column floats over the centre there, but
   * beside Git, which floats it by the content's width (`floats`).
   */
  floating = $state(false);
  /** The column's width, the same in every place; null: as wide as the content gives it (`panelAuto`). */
  panelWidth = $state<number | null>(null);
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
  #focus = $state.raw<{ panel: ColumnId; focus: PanelFocus } | null>(null);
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

  /** The set on screen. */
  get #strip(): Strip {
    return this.#sets.shown;
  }

  /** The stored tabs are in the strip: from here on it may be written. */
  get restored(): boolean {
    return this.#restored;
  }

  /** The tabs of the set on screen. */
  readonly tabs: readonly TabRef[] = $derived.by(() =>
    tabsOf(this.#strip, {
      chat: this.chatId === null ? null : this.projectOfChat(this.chatId),
      composer: this.#deps.composerProject(),
    }),
  );

  /** The opened tabs of every project's set, each once: what has a buffer, a page or a frame. */
  readonly allTabs: readonly TabRef[] = $derived(allTabs(this.#sets));

  readonly active: TabRef = $derived.by(
    () => this.tabs.find((t) => t.id === this.#strip.active) ?? (this.tabs[0] as TabRef),
  );

  /**
   * While New chat is the head, the tab of the chat that was the head before it: its view stays
   * mounted, hidden, so going back finds it as it was left. Null otherwise.
   */
  readonly keptChat: TabRef | null = $derived.by(() => {
    const id = this.#left;
    if (id === null || chatBefore(this.#sets) !== id) return null;
    return { id: CHAT_TAB, kind: 'chat', title: '', projectId: this.projectOfChat(id), chatId: id };
  });

  /** The head chat of the set on screen, whatever tab shows; null: New chat is the head. */
  get chatId(): SessionId | null {
    return this.#strip.chatId;
  }

  /** The project whose set of tabs is on screen; null: the set of no project. */
  get setProject(): ProjectId | null {
    return this.#strip.projectId;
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
   * The project in view: the active tab's, else the project of the set on screen, else the last one
   * that had one. Finding a file, Git, the + menu, the Changes and Files panels and new terminals
   * work in it.
   */
  get projectId(): ProjectId | null {
    const own = this.active.projectId;
    if (own !== null && (this.active.kind !== 'new' || this.#deps.hasProject(own))) return own;
    for (const id of [this.#strip.projectId, this.#lastProject])
      if (id !== null && this.#deps.hasProject(id)) return id;
    return null;
  }

  /** Changes the set on screen. `renamed`: a tab that only takes another id. */
  #update(change: (s: Strip) => Strip, renamed?: string): void {
    this.#updateSets((sets) => withShown(sets, change(sets.shown)), renamed);
  }

  /**
   * Changes the sets. A tab leaves the window (its buffer, its page) only when it leaves the
   * last set that had it. `renamed`: a tab that only takes another id.
   */
  #updateSets(change: (sets: TabSets) => TabSets, renamed?: string): void {
    const before = this.#sets;
    const next = change(before);
    if (next === before) return;
    // The tab that is left is the last one that had a project, if it has one.
    const own = this.active.projectId;
    if (own !== null) this.#lastProject = own;
    if (next.shown.chatId !== null) this.#left = null;
    else if (before.shown.chatId !== null) this.#left = before.shown.chatId;
    this.#sets = next;
    this.#save();
    const gone = goneTabs(before, next).filter((t) => t.id !== renamed);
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

  /**
   * Closes what `change` closes, minus the tabs the guard holds back. `change` only closes tabs: every
   * set keeps its place.
   */
  #close(change: (sets: TabSets) => TabSets, force = false): void {
    const before = this.#sets;
    const after = change(before);
    if (after === before) return;
    // A tab that is still open in another set needs no answer.
    const gone = goneTabs(before, after);
    const held = force || gone.length === 0 ? [] : (this.closeHooks?.hold(gone) ?? []);
    if (held.length === 0) this.#updateSets(() => after);
    else {
      const wanted = setsOf(after);
      const redo = (s: Strip, i: number): Strip => {
        const there = wanted[i];
        const ids = closedIds(s, there).filter((id) => !held.includes(id));
        // A temporary tab that would have gone still goes.
        if (s.temp !== null && there?.temp === null) ids.push(s.temp);
        return closeTabs(s, ids);
      };
      this.#updateSets((sets) => {
        let i = 0;
        return everySet(sets, (s) => redo(s, i++));
      });
    }
    // What waited for the user's answer may belong to a project that is gone by now.
    if (this.#restored)
      this.#updateSets((sets) =>
        everySet(sets, (s) =>
          forgetClosed(s, (t) => t.projectId === null || this.#deps.hasProject(t.projectId)),
        ),
      );
  }

  /** Closes in the set on screen what `change` closes there, minus what the guard holds back. */
  #closeShown(change: (s: Strip) => Strip, force = false): void {
    this.#close((sets) => withShown(sets, change(sets.shown)), force);
  }

  /**
   * Past the most tabs the least recent files close; never one with unsaved edits, nor the one
   * that was just opened. `every`: in every set, else in the one on screen.
   */
  #makeRoom(opened: string | null, options: CloseOptions = {}, every = false): void {
    const dirty = (id: string) => this.closeHooks?.dirty?.(id) ?? false;
    const room = (s: Strip) => makeRoom(s, (id) => id === opened || dirty(id), options);
    this.#close((sets) => (every ? everySet(sets, room) : withShown(sets, room(sets.shown))));
  }

  /**
   * The user opens a chat: its project's set of tabs comes on screen with the chat at its head. Beside
   * a page the chat on screen already stands, the page keeps its tab.
   */
  showChat(id: SessionId, projectId: ProjectId | null = null): void {
    if (projectId !== null) this.#chatProject = { id, project: projectId };
    const project = projectId ?? this.projectOfChat(id) ?? this.#strip.projectId;
    this.#updateSets((sets) => showChatSet(sets, id, project, { stay: this.beside }));
  }

  /**
   * New chat started chat `id`: the chat takes New chat's place at the head, and comes on screen. What
   * stood beside New chat stands beside its chat: Send changes nothing on screen.
   */
  startChat(id: SessionId, projectId: ProjectId | null = null): void {
    const beside = this.chatId === null ? this.#newShown : undefined;
    if (projectId !== null) this.#chatProject = { id, project: projectId };
    const project = projectId ?? this.projectOfChat(id) ?? this.#strip.projectId;
    this.#updateSets((sets) => showChatSet(sets, id, project));
    if (beside !== undefined && beside !== this.panel) this.#setPanel(beside);
  }

  /**
   * New chat comes on screen at the head of a project's set: `projectId`'s, else the project's whose
   * set is on screen, else the composer's. Its composer starts a chat there.
   */
  showNew(projectId?: ProjectId | null): void {
    const project = projectId ?? this.#strip.projectId ?? this.#deps.composerProject();
    this.#updateSets((sets) => showNewSet(sets, project));
    this.#presetNew();
  }

  /** The composer of New chat on screen was moved to another project: that project's set comes. */
  moveNew(projectId: ProjectId | null): void {
    if (this.#strip.chatId !== null || this.#strip.projectId === projectId) return;
    this.#updateSets((sets) => showNewSet(sets, projectId));
  }

  /** New chat is the head on screen: its composer starts a chat in the set's project. */
  #presetNew(): void {
    const { chatId, projectId } = this.#strip;
    if (chatId === null && projectId !== null) this.#deps.presetProject(projectId);
  }

  showInbox(): void {
    this.#update((s) => showTemp(s, 'inbox'));
  }

  /**
   * Opens a tab among its project's tabs. One of another project than the set on screen's brings
   * that project's set on screen first, as it was left (its head chat, else its New chat); one opened
   * in the background waits there. A page, of no project, opens on screen; so does everything before
   * the stored tabs are back, which sort it out.
   */
  open(tab: TabInput, options: OpenOptions = {}): void {
    const scope = tab.target?.scope;
    const own = scope === undefined ? null : this.projectOfScope(scope);
    const ref: TabRef = { ...tab, projectId: tab.projectId === undefined ? own : tab.projectId };
    const away = this.#elsewhere(ref.projectId);
    if (away !== null && !options.background) this.showProject(away);
    const into = away !== null && options.background ? away : this.#strip.projectId;
    this.#updateSets((sets) => changeSet(sets, into, (s) => openTab(s, ref, options)));
    this.#makeRoom(ref.id, {}, into !== this.#strip.projectId);
  }

  /** A tab's project when it is not the one whose set is on screen, once the stored tabs are back. */
  #elsewhere(projectId: ProjectId | null): ProjectId | null {
    if (!this.#restored || projectId === null || projectId === this.#strip.projectId) return null;
    return this.#deps.hasProject(projectId) ? projectId : null;
  }

  /**
   * The project's set comes on screen as it was left: with its head chat (the one of its chats the
   * user looked at last), else with its New chat. Its own set on screen already stays as it is.
   */
  showProject(id: ProjectId): void {
    if (this.#strip.projectId === id) return;
    const head = setOf(this.#sets, id)?.chatId ?? null;
    if (head === null) this.showNew(id);
    else this.#updateSets((sets) => showChatSet(sets, head, id));
  }

  activate(id: string): void {
    this.#update((s) => activate(s, id));
  }

  /** The tab has a close mark; the head, the chat or New chat, never has one. */
  closable(id: string): boolean {
    return closable(this.#strip, id);
  }

  /**
   * Closes a tab of the set on screen. A tab that is not on screen (a page that closed itself)
   * closes wherever it is.
   */
  close(id: string): void {
    if (closable(this.#strip, id)) this.#closeShown((s) => closeTabs(s, [id]));
    else this.#close((sets) => everySet(sets, (s) => closeTabs(s, [id])));
  }
  closeOthers(id: string): void {
    this.#closeShown((s) => closeOthers(s, id));
  }
  closeToRight(id: string): void {
    this.#closeShown((s) => closeToRight(s, id));
  }
  /** Closes the opened tabs on screen that have no unsaved edits. */
  closeSaved(): void {
    const dirty = (id: string) => this.closeHooks?.dirty?.(id) ?? false;
    this.#closeShown((s) => closeSaved(s, dirty));
  }
  /**
   * Closes tabs without asking (their files were saved, or the user discarded them), in every set
   * that has them.
   */
  forceClose(ids: readonly string[]): void {
    this.#close((sets) => everySet(sets, (s) => closeTabs(s, ids)), true);
  }
  /** Ctrl+Shift+T. What gives way to it comes back last, so the key goes on through the list. */
  reopen(): void {
    const [tab] = this.#strip.closed;
    if (!tab) return;
    this.#update(reopenClosed);
    this.#makeRoom(tab.id, { last: true });
  }
  move(id: string, index: number): void {
    this.#update((s) => moveTab(s, id, index));
  }
  patch(id: string, patch: Partial<Pick<TabRef, 'title' | 'reveal' | 'mode'>>): void {
    this.#update((s) => patchTab(s, id, patch));
  }
  /** Points a tab at a renamed or moved file (its id follows the new path), in every set. */
  retarget(id: string, next: TabInput): void {
    const tab = allTabs(this.#sets).find((t) => t.id === id);
    if (tab)
      this.#updateSets(
        (sets) => everySet(sets, (s) => retargetTab(s, id, { ...next, projectId: tab.projectId })),
        id,
      );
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
    this.open({ id: gitId(projectId), kind: 'git', title: '', projectId });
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
    const numbers = setsOf(this.#sets).flatMap((s) => [...s.open, ...s.closed].map((t) => t.untitled ?? 0));
    const n = Math.max(0, ...numbers) + 1;
    const tab: TabRef = { id: untitledId(n), kind: 'file', title: name, projectId, untitled: n };
    this.open(tab, { background: o.background });
    return allTabs(this.#sets).find((t) => t.id === tab.id) ?? tab;
  }

  /** A read-only document of a chat, such as its plan. */
  openDoc(chatId: SessionId, name: string, title: string): void {
    const projectId = this.projectOfChat(chatId);
    this.open({ id: docId(chatId, name), kind: 'doc', title, chatId, projectId });
  }

  /**
   * The window leaves the chat (archived, deleted): its documents close, and where it was the head
   * New chat of its project takes its place. The project's tabs stay.
   */
  leaveChat(id: SessionId): void {
    this.#updateSets((sets) => leaveChatSet(sets, id));
    this.#left = null;
    this.#presetNew();
  }

  /** The chat is gone: its documents close, the project's other tabs stay. */
  dropChat(id: SessionId): void {
    this.#updateSets((sets) => leaveChatSet(sets, id));
    this.#presetNew();
  }

  /**
   * The project is gone: its tabs close in every set through the guard (unsaved edits ask first), and
   * its own set goes. Of that set only the edits the user keeps join the set on screen: what the
   * guard held back, and tabs of other projects with unsaved edits; the rest closes with it.
   */
  dropProject(id: ProjectId): void {
    const has = (s: Strip) =>
      s.projectId === id || tabsOfProject(s, id).length > 0 || s.closed.some((t) => t.projectId === id);
    if (!setsOf(this.#sets).some(has)) return;
    this.#close((sets) =>
      everySet(sets, (s) =>
        closeTabs(
          s,
          tabsOfProject(s, id).map((t) => t.id),
        ),
      ),
    );
    // Those the guard let go are gone for good.
    this.#updateSets((sets) =>
      everySet(sets, (s) =>
        tabsOfProject(s, id).length === 0 ? dropProject(s, id) : forgetClosed(s, (t) => t.projectId !== id),
      ),
    );
    const into = this.#deps.composerProject();
    const dirty = (tab: string) => this.closeHooks?.dirty?.(tab) ?? false;
    // The project's own tabs still open are the ones the guard held back.
    const stays = (tab: TabRef) => tab.projectId === id || dirty(tab.id);
    this.#updateSets((sets) => retireSet(sets, id, into === id ? null : into, stays));
    this.#presetNew();
  }

  // ---- The right column ----

  /**
   * Whose record the column shows beside the tab on screen; null: the tab has no column (a page, the
   * Inbox) or a chat stands beside a page.
   */
  get place(): ColumnPlace | null {
    const kind = this.active.kind;
    if (this.beside || !hasPanels(kind)) return null;
    if (kind === 'git') return 'git';
    return this.chatId !== null ? 'chat' : 'new';
  }

  /**
   * Pane `id` has something to show in the set on screen: with a chat at its head every standard one;
   * with New chat, which has no chat yet, the project's, once there is a project. An extra only beside
   * the kind of tab that adds it.
   */
  available(id: ColumnId): boolean {
    if (this.panelOff?.(id)) return false;
    if (isExtra(id)) return EXTRAS_OF[this.active.kind]?.includes(id) ?? false;
    return this.chatId !== null || (isProjectPanel(id) && this.projectId !== null);
  }

  /**
   * Pane `id` has nothing to be about where the set on screen is (Changes outside a repository,
   * Commit details without a commit): its button is gone and it does not show; what was open comes
   * back with what it is about.
   */
  panelOff: ((id: ColumnId) => boolean) | null = null;

  /** Pane `id` can show beside the tab on screen. */
  fits(id: ColumnId): boolean {
    return this.place !== null && this.available(id);
  }

  /**
   * The column floats over the view instead of standing beside it: beside Git where the content has
   * no room for it beside the graph's least width, elsewhere in a narrow window.
   */
  get floats(): boolean {
    if (this.place !== 'git') return this.floating;
    return this.contentWidth > 0 && this.contentWidth < GIT_DOCKS_FROM;
  }

  /** The width the column takes by itself in content `content` px wide. */
  panelAuto(content: number): number {
    return clamp(Math.round(PANEL_AUTO.share * content), PANEL_AUTO.min, PANEL_AUTO.max);
  }

  /** The column's width on screen: the one wanted, within what the content leaves it. */
  get panelSize(): number {
    const content = this.contentWidth;
    const wanted = this.panelWidth ?? this.panelAuto(content);
    if (content === 0) return wanted;
    const room = !this.floats
      ? Math.max(PANEL_WIDTH.min, content - CENTRE_MIN - ISLAND_GAP)
      : this.place === 'git'
        ? Math.max(PANEL_WIDTH.min, content - ISLAND_GAP - GIT_GRAPH_LEAST)
        : content;
    return Math.min(wanted, room);
  }

  /** New chat's panel is open: as the user left it, else by itself where it has room. */
  get #newOpen(): boolean {
    return this.newPanel.open ?? !this.floating;
  }

  /** What shows beside the set on screen while New chat is its head. */
  get #newShown(): ProjectPanelId | null {
    return this.#newOpen && this.projectId !== null ? this.newPanel.id : null;
  }

  /** Git's column is open: as the user left it, else where it docks. */
  get #gitOpen(): boolean {
    return this.gitPanel.open ?? !this.floats;
  }

  /**
   * The pane that shows beside the tab on screen: with a chat at the head the open one; with New chat
   * there its own, once there is a project for it to show; beside Git Git's.
   */
  get panelShown(): ColumnId | null {
    const place = this.place;
    if (place === null) return null;
    const id =
      place === 'git'
        ? this.#gitOpen
          ? this.gitPanel.id
          : null
        : place === 'chat'
          ? this.panel
          : this.#newShown;
    return id !== null && this.available(id) ? id : null;
  }

  /** The pane Ctrl+Alt+B closes or opens beside the tab on screen; its button takes the focus. */
  get panelToggled(): ColumnId {
    const place = this.place ?? (this.chatId !== null ? 'chat' : 'new');
    if (place === 'git') return this.gitPanel.id;
    return place === 'new' ? this.newPanel.id : (this.panel ?? this.lastPanel);
  }

  #setPanel(id: PanelId | null): void {
    // The Context panel opens on its home.
    if (id === 'context' && this.panel !== 'context') this.context = { ...this.context, page: 'home' };
    this.panel = id;
    if (id !== null) this.lastPanel = id;
    this.#save();
  }

  #setNewPanel(id: ProjectPanelId | null): void {
    this.newPanel = id === null ? { ...this.newPanel, open: false } : { id, open: true };
    this.#save();
  }

  /**
   * Git's column shows `id`; one that is open stays as open as it was. Null: it closes, and where it
   * floats it gives way, to show by itself again where it docks: only the user's own close of a
   * column that stands beside the graph stays.
   */
  #setGitPanel(id: ColumnId | null): void {
    const before = this.gitPanel;
    if (id === null) this.gitPanel = { ...before, open: this.floats ? null : false };
    else {
      const shown = this.panelShown;
      // The Context panel opens on its home.
      if (id === 'context' && shown !== 'context') this.context = { ...this.context, page: 'home' };
      this.gitPanel = { id, open: shown !== null ? before.open : true };
    }
    this.#save();
  }

  /** Pane `id` shows beside the tab on screen, the column opened if it was closed. */
  #show(id: ColumnId): void {
    const place = this.place;
    if (place === 'git') this.#setGitPanel(id);
    else if (isExtra(id)) return;
    else if (place === 'new' || (this.chatId === null && place === null)) {
      if (isProjectPanel(id)) this.#setNewPanel(id);
    } else this.#setPanel(id);
  }

  /**
   * A click on a pane's button: shows it, opening the column if needed, or closes the column on the
   * button that is lit. While New chat is the head without a project nothing can show, and nothing
   * changes.
   */
  togglePanel(id: ColumnId): void {
    if (!this.available(id) || this.place === null) return;
    if (this.panelShown === id) this.closePanel();
    else this.#show(id);
  }

  /**
   * What the user picked in a view shows in the column: it opens if it was closed and takes the place
   * of whatever pane showed (a row of Git's graph clicked).
   */
  showColumn(id: ColumnId): void {
    if (this.fits(id) && this.panelShown !== id) this.#show(id);
  }

  /**
   * What a view selects changed its pane from `from` to `to` by itself (the keys, a commit made): a
   * column that was showing `from` shows `to`; a closed one, or one on anything else, stays as it is.
   * Git's alone.
   */
  followColumn(from: ColumnId, to: ColumnId): void {
    if (this.place !== 'git' || from === to || this.panelShown !== from || !this.available(to)) return;
    this.#setGitPanel(to);
  }

  /** A Git tab opens on the uncommitted changes: Commit details left in its record is Changes again. */
  gitPanelAtWork(): void {
    if (this.gitPanel.id !== 'commit') return;
    this.gitPanel = { ...this.gitPanel, id: 'changes' };
    this.#save();
  }

  /** Ctrl+Alt+B: closes the column, or opens the last pane; nothing beside a tab without the column. */
  toggleLastPanel(): void {
    const place = this.place;
    if (place === null) return;
    if (place === 'git') {
      if (this.panelShown !== null) return this.closePanel();
      // Commit details with nothing to show: Changes comes in its place.
      const last = this.gitPanel.id;
      const id = this.available(last) ? last : isExtra(last) && this.available('changes') ? 'changes' : null;
      if (id !== null) this.#setGitPanel(id);
    } else if (place === 'chat') {
      // One that is off here is shut; the last one opens where it has something to be about.
      const open = this.panel !== null && !this.panelOff?.(this.panel);
      if (open) this.#setPanel(null);
      else if (this.available(this.lastPanel)) this.#setPanel(this.lastPanel);
    } else if (this.available(this.newPanel.id)) this.#setNewPanel(this.#newOpen ? null : this.newPanel.id);
  }

  /**
   * A command opens a pane where the user is. From a tab without the column the most recent tab that
   * has it comes on screen first. While New chat is the head a chat's panel has nothing to show:
   * nothing changes, the chats' panel neither.
   */
  openPanel(id: ColumnId, focus: PanelFocus = {}): void {
    if (!this.available(id)) return;
    if (this.place === null) {
      const at = this.#strip.recent.find((x) => this.tabs.some((t) => t.id === x && hasPanels(t.kind)));
      // Without any, the panel waits for the first one.
      if (at !== undefined) this.activate(at);
      if (!this.available(id)) return;
    }
    this.#show(id);
    if (id === 'context' && focus.page) this.setContext({ page: focus.page });
    this.#focus = Object.keys(focus).length > 0 ? { panel: id, focus } : null;
  }

  /**
   * Closes the column beside the tab on screen (a click outside it or Esc, where it floats). Floating
   * beside New chat or Git it gives way and shows by itself again where it has room: only the user's
   * own close of a column that stands beside the view stays.
   */
  closePanel(): void {
    const place = this.place ?? (this.chatId !== null ? 'chat' : 'new');
    if (place === 'git') {
      if (this.panelShown !== null) this.#setGitPanel(null);
      return;
    }
    if (place === 'chat') {
      this.#setPanel(null);
      return;
    }
    if (this.#newShown === null) return;
    if (!this.floating) this.#setNewPanel(null);
    else {
      this.newPanel = { ...this.newPanel, open: null };
      this.#save();
    }
  }

  /** What the panel was asked to show; a view takes it once, as it acts on it. */
  panelFocus(id: ColumnId): PanelFocus | null {
    return this.#focus?.panel === id ? this.#focus.focus : null;
  }
  takePanelFocus(id: ColumnId): PanelFocus | null {
    const focus = this.panelFocus(id);
    if (focus) this.#focus = null;
    return focus;
  }

  /** Within its bounds; null: as wide as the content gives it, again. */
  setPanelWidth(width: number | null, save = true): void {
    this.panelWidth =
      width === null || !Number.isFinite(width)
        ? null
        : clamp(Math.round(width), PANEL_WIDTH.min, PANEL_WIDTH.max);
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
    // A record from before New chat had a panel of its own: Files shows there by itself.
    const beside = raw.newPanel as Raw | null | undefined;
    const own = beside && typeof beside === 'object' ? id(beside.id) : null;
    if (own !== null && isProjectPanel(own))
      this.newPanel = { id: own, open: typeof beside?.open === 'boolean' ? beside.open : null };
    // Git opens on the uncommitted changes: Commit details left open comes back as Changes.
    const git = raw.gitPanel as Raw | null | undefined;
    const gitId = git && typeof git === 'object' ? columnId(git.id) : null;
    if (gitId !== null)
      this.gitPanel = {
        id: gitId === 'commit' ? 'changes' : gitId,
        open: typeof git?.open === 'boolean' ? git.open : null,
      };
    // The width the column had by itself before it followed the content's is that again.
    const width = size(raw.panelWidth);
    if (width !== null && Math.round(width) !== PANEL_WIDTH.default)
      this.panelWidth = clamp(Math.round(width), PANEL_WIDTH.min, PANEL_WIDTH.max);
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
      const open = Array.isArray(context.open)
        ? context.open.filter((x): x is string => typeof x === 'string' && x.length <= 40).slice(0, 20)
        : DEFAULT_CONTEXT.open;
      this.context = { page: DEFAULT_CONTEXT.page, open };
    }
  }

  /**
   * The app's chats and projects, whenever they change. The first time the tabs come back as they
   * were left; from then on what is gone leaves the window: a chat, its documents, a project's
   * tabs (unsaved edits ask, once).
   */
  follow(lists: Lists): void {
    this.restore(lists);
    const gone = strangersOfSets(this.#sets, {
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
      projectOf: (id: SessionId) =>
        lists.sessions.find((c) => c.session.id === id)?.session.projectId ?? null,
      composer: this.#deps.composerProject(),
    };
    const early = this.#sets;
    const stored = restoreSets(this.#record(), known);
    let sets = stored;
    // Where the user is already wins over where they were: every project's set they came to while
    // the app loaded comes on screen in turn with the head they chose and what they opened in it, the
    // one on screen last. What opened before they went anywhere joins the tabs that come back on
    // screen.
    const now = early.shown;
    const untouched =
      early.parked.length === 0 &&
      now.projectId === null &&
      now.open.length === 0 &&
      now.temp === null &&
      now.active === NEW_TAB;
    if (!untouched) {
      for (const strip of [...early.parked].reverse().concat(now)) {
        if (strip.projectId !== null) sets = showSet(sets, strip.projectId);
        let shown = mergeSets(sets.shown, closeTabs(strip, strip.temp ? [strip.temp] : []));
        if (strip.projectId !== null) shown = showHead(shown, strip.chatId, { stay: true });
        sets = withShown(sets, shown);
      }
      sets = withShown(sets, now.temp ? showTemp(sets.shown, now.temp) : activate(sets.shown, now.active));
      // New chat they went to goes back to the chat before it, else to the one that came back.
      const came =
        stored.shown.chatId === null ? null : { chatId: stored.shown.chatId, tab: stored.shown.active };
      const back = early.before ?? came ?? stored.before;
      if (now.projectId !== null) sets = { ...sets, before: now.chatId === null ? back : null };
    }
    // A window that never had a project shows New chat of the composer's.
    if (sets.shown.projectId === null && known.composer !== null) sets = showNewSet(sets, known.composer);
    this.#sets = sets;
    this.#makeRoom(null, { last: true }, true);
    this.#presetNew();
    this.#save();
  }

  /** The window as at the first start, and nothing of it stored (the dev mocks' worlds). */
  forget(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#restored = false;
    this.#held = [];
    this.#sets = emptySets();
    this.#left = null;
    this.#lastProject = null;
    this.#chatProject = null;
    this.#focus = null;
    this.sideBar = true;
    this.panel = null;
    this.lastPanel = 'agents';
    this.newPanel = DEFAULT_NEW_PANEL;
    this.gitPanel = DEFAULT_GIT_PANEL;
    this.panelWidth = null;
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
      [SETS_KEY]: storableSets(this.#sets),
      projectId: this.projectId,
      sideBar: this.sideBar,
      panel: this.panel,
      lastPanel: this.lastPanel,
      newPanel: this.newPanel,
      gitPanel: this.gitPanel,
      panelWidth: this.panelWidth,
      terminalHeight: this.terminalHeight,
      panes: this.panes,
      split: this.split,
      context: { open: this.context.open },
    };
    try {
      this.#deps.storage?.setItem(LAYOUT_KEY, JSON.stringify(record));
    } catch {
      // No storage (private window, tests): the layout lasts for this run.
    }
  }
}
