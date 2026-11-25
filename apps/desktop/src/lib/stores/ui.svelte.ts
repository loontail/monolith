// View state of the window: sidebar, palette, settings dialog, the open chat and its
// panels, which projects are expanded and which chats hold a result not yet seen.

import { SvelteSet } from 'svelte/reactivity';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type { TabKind } from '$lib/layout/tabs';
import type { ProjectId } from '$lib/ipc/client';
import type { SessionId } from '$lib/runtime/types';

/**
 * A registry entry: an id the view state keeps and the label of its button. Each view
 * registry (W2-00b) pairs it with its component: PANEL_TAB_VIEWS for the chat panel's tabs,
 * SETTINGS_SECTION_VIEWS for Settings. The pair is checked by the type (a Record over the
 * ids); the components stay out of the stores, which components import.
 */
export interface ViewEntry<Id extends string = string> {
  readonly id: Id;
  readonly label: MessageKey;
}

/** Settings sections, in the order of the dialog's list (components/settings/sections.ts). */
export const SETTINGS_SECTIONS = [
  { id: 'general', label: 'settings.general' },
  { id: 'chats', label: 'settings.chats' },
  { id: 'accounts', label: 'settings.accounts' },
  { id: 'projects', label: 'settings.projects' },
  { id: 'terminal', label: 'settings.terminal' },
  // W4-08b: links, search, third parties and the identities of the browser pane.
  { id: 'browser', label: 'browser.section' },
  { id: 'commandLine', label: 'settings.commandLine' },
  // W4-12: the section shell; W4-10 adds its panel inside (components/settings/languages).
  { id: 'languageServers', label: 'lsp.section' },
  // W3-07: the rules of a running chat, read-only (components/permissions).
  { id: 'permissions', label: 'permissions.section' },
  { id: 'about', label: 'settings.about' },
] as const satisfies readonly ViewEntry[];
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]['id'];

/**
 * The context panel's chat section, in order (components/chat/panel/tabs.ts; W3-13 phase B kept
 * the name so work packages that register here need no rebase, docs/design/ide-layout.md §14).
 */
export const PANEL_TABS = [
  // W3-01a: what runs in the chat, with a Stop on each (components/activity/ActivityTab).
  { id: 'activity', label: 'activity.tab' },
  { id: 'changes', label: 'panel.changes' },
  { id: 'todos', label: 'panel.todos' },
  { id: 'usage', label: 'panel.usage' },
  { id: 'extensions', label: 'panel.extensions' },
  // W3-07: the rules this chat's Claude Code applies, read-only (components/permissions).
  { id: 'permissions', label: 'panel.permissions' },
  { id: 'plan', label: 'panel.plan' },
  { id: 'folders', label: 'panel.folders' },
] as const satisfies readonly ViewEntry[];
export type PanelTab = (typeof PANEL_TABS)[number]['id'];

/**
 * The bottom panel's views, in order (components/layout/bottom-panels.ts). W3-15 adds the
 * region with its first view; W3-13 phase B owns its place in the layout.
 */
export const BOTTOM_PANELS = [
  { id: 'terminal', label: 'terminal.panel' },
  // W4-10: the language servers' problems (components/workspace/ProblemsPanel).
  { id: 'problems', label: 'problems.panel' },
] as const satisfies readonly ViewEntry[];
export type BottomPanel = (typeof BOTTOM_PANELS)[number]['id'];

/**
 * The context panel's project section, in order (components/layout/project-views.ts): the
 * project's files (W3-13 over W3-06a's listing; W3-14 deepens it), its repositories (W4-04)
 * and find in files (W4-05). A view is listed only while it works (PROJECT_VIEW_SHOWN).
 */
export const PROJECT_VIEWS = [
  { id: 'files', label: 'layout.files' },
  { id: 'git', label: 'layout.git' },
  { id: 'search', label: 'layout.search' },
] as const satisfies readonly ViewEntry[];
export type ProjectView = (typeof PROJECT_VIEWS)[number]['id'];

/**
 * The centre's tab kinds, in no order (components/layout/tab-kinds.ts). The chat kind is
 * W3-13's and pinned; W3-14 fills 'file' with its editor, W3-06b 'preview' (images, media,
 * Markdown, JSON, CSV, large text, hex), W4-03 'diff', W4-04 'gitRepo' (a repository's
 * history) and W4-08b 'browser'.
 */
export const CENTER_TAB_KINDS = [
  { id: 'chat', label: 'layout.kind.chat' },
  { id: 'file', label: 'layout.kind.file' },
  { id: 'preview', label: 'layout.kind.preview' },
  { id: 'diff', label: 'layout.kind.diff' },
  { id: 'review', label: 'layout.kind.review' },
  { id: 'gitRepo', label: 'layout.kind.gitRepo' },
  { id: 'browser', label: 'layout.kind.browser' },
] as const satisfies readonly ViewEntry<TabKind>[];

/** A registered tab's id, or null (a stale or unknown name). */
export function panelTabOf(name: string): PanelTab | null {
  return PANEL_TABS.find((tab) => tab.id === name)?.id ?? null;
}

/** Where the expanded projects are remembered (a per-window convenience, not a setting). */
const EXPANDED_KEY = 'monolith.sidebar.expanded';
/** Where the chats with a result not yet seen are remembered (the same kind of convenience). */
const UNSEEN_KEY = 'monolith.sidebar.unseen';
const MAX_IDS = 500;

function loadIds(key: string): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list)
      ? list.filter((x): x is string => typeof x === 'string').slice(0, MAX_IDS)
      : [];
  } catch {
    return [];
  }
}

function saveIds(key: string, ids: Iterable<string>): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify([...ids].slice(-MAX_IDS)));
  } catch {
    // No storage (private window, tests): the set lives for this run.
  }
}

export class UiStore {
  sidebarOpen = $state(true);
  paletteOpen = $state(false);
  /** The text the palette opens with (e.g. a filter token). */
  paletteQuery = $state('');
  settingsOpen = $state(false);
  /** The Inbox shows (the title bar's popover). */
  inboxOpen = $state(false);
  section = $state<SettingsSection>('general');
  /** The open chat; null shows the home screen. */
  chatId = $state<string | null>(null);
  /** The project the home composer starts a chat in. */
  composerProjectId = $state<ProjectId | null>(null);
  /** The sign-in console has keyboard focus: its keys belong to the CLI (brief 8.7). */
  terminalFocused = $state(false);
  panelOpen = $state(false);
  panelTab = $state<PanelTab>('changes');
  /** The bottom panel shows. Never remembered: it is hidden at every start (W3-15). */
  bottomOpen = $state(false);
  bottomPanel = $state<BottomPanel>('terminal');
  expanded = new SvelteSet<ProjectId>(loadIds(EXPANDED_KEY));
  /** Chats with a finished answer the user has not opened yet (the sidebar's "•"). */
  unseen = new SvelteSet<SessionId>(loadIds(UNSEEN_KEY));
  /** Projects in a waiting episode, each expanded once for it (`expandWaiting`). */
  #waiting: readonly ProjectId[] = [];
  /** Projects whose chat list shows every chat, not only the first few. */
  showAll = new SvelteSet<ProjectId>();
  /** The project being renamed or removed (their dialogs). */
  renaming = $state<ProjectId | null>(null);
  removing = $state<ProjectId | null>(null);

  openSettings(section?: SettingsSection): void {
    if (section) this.section = section;
    this.paletteOpen = false;
    this.settingsOpen = true;
  }

  closeSettings(): void {
    this.settingsOpen = false;
  }

  /** The Inbox, over whatever is on screen (a notification without a chat, the tray menu). */
  openInbox(): void {
    this.paletteOpen = false;
    this.settingsOpen = false;
    this.inboxOpen = true;
  }

  /** Shows `panel` in the bottom panel, or hides the panel when it already shows it. */
  toggleBottom(panel: BottomPanel): void {
    if (this.bottomOpen && this.bottomPanel === panel) {
      this.bottomOpen = false;
      return;
    }
    this.bottomPanel = panel;
    this.bottomOpen = true;
  }

  openPalette(query = ''): void {
    this.paletteQuery = query;
    this.paletteOpen = true;
  }

  togglePalette(): void {
    if (this.paletteOpen) this.paletteOpen = false;
    else this.openPalette();
  }

  /** The home composer, in `projectId` when given. */
  newChat(projectId?: ProjectId | null): void {
    // The context panel stays: its project section belongs to the project (W3-13).
    this.chatId = null;
    if (projectId !== undefined) this.composerProjectId = projectId;
  }

  openChat(id: string, projectId: ProjectId): void {
    this.chatId = id;
    if (this.unseen.delete(id)) saveIds(UNSEEN_KEY, this.unseen);
    if (!this.expanded.has(projectId)) {
      this.expanded.add(projectId);
      saveIds(EXPANDED_KEY, this.expanded);
    }
  }

  toggleExpanded(id: ProjectId): void {
    if (this.expanded.has(id)) this.expanded.delete(id);
    else this.expanded.add(id);
    saveIds(EXPANDED_KEY, this.expanded);
  }

  /** A chat finished an answer (a live `turnCompleted`): marked unless it is open. */
  resultArrived(id: SessionId): void {
    if (this.chatId === id || this.unseen.has(id)) return;
    this.unseen.add(id);
    saveIds(UNSEEN_KEY, this.unseen);
  }

  /**
   * The projects with a chat that needs the user now. Each one whose waiting episode starts
   * here expands, once (ux-audit P0-6): a collapse while its chats still wait stays, and
   * the episode ends when none of them waits. Returns the projects whose episode started.
   */
  expandWaiting(waiting: ReadonlySet<ProjectId>): ProjectId[] {
    const started = [...waiting].filter((id) => !this.#waiting.includes(id));
    this.#waiting = [...waiting];
    const closed = started.filter((id) => !this.expanded.has(id));
    for (const id of closed) this.expanded.add(id);
    if (closed.length > 0) saveIds(EXPANDED_KEY, this.expanded);
    return started;
  }
}
