// View state of the window: sidebar, palette, settings dialog, the open chat and its
// panels, and which projects are expanded.

import { SvelteSet } from 'svelte/reactivity';
import type { ProjectId } from '$lib/ipc/client';

export type SettingsSection = 'general' | 'accounts' | 'projects' | 'commandLine' | 'about';
export type PanelTab = 'changes' | 'todos' | 'usage';

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  'general',
  'accounts',
  'projects',
  'commandLine',
  'about',
];
export const PANEL_TABS: readonly PanelTab[] = ['changes', 'todos', 'usage'];

/** Where the expanded projects are remembered (a per-window convenience, not a setting). */
const EXPANDED_KEY = 'dardanus.sidebar.expanded';

function loadExpanded(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(EXPANDED_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string').slice(0, 500) : [];
  } catch {
    return [];
  }
}

function saveExpanded(ids: Iterable<string>): void {
  try {
    globalThis.localStorage?.setItem(EXPANDED_KEY, JSON.stringify([...ids]));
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
  section = $state<SettingsSection>('general');
  /** The open chat; null shows the home screen. */
  chatId = $state<string | null>(null);
  /** The project the home composer starts a chat in. */
  composerProjectId = $state<ProjectId | null>(null);
  /** The sign-in console has keyboard focus: its keys belong to the CLI (brief 8.7). */
  terminalFocused = $state(false);
  panelOpen = $state(false);
  panelTab = $state<PanelTab>('changes');
  expanded = new SvelteSet<ProjectId>(loadExpanded());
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
    this.chatId = null;
    this.panelOpen = false;
    if (projectId !== undefined) this.composerProjectId = projectId;
  }

  openChat(id: string, projectId: ProjectId): void {
    this.chatId = id;
    if (!this.expanded.has(projectId)) {
      this.expanded.add(projectId);
      saveExpanded(this.expanded);
    }
  }

  toggleExpanded(id: ProjectId): void {
    if (this.expanded.has(id)) this.expanded.delete(id);
    else this.expanded.add(id);
    saveExpanded(this.expanded);
  }
}
