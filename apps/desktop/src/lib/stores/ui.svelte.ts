// View state of the window: sidebar, palette, settings dialog, the open chat and its
// panels, and which projects are expanded.

import { SvelteSet } from 'svelte/reactivity';
import type { ProjectId } from '$lib/ipc/client';

export type SettingsSection = 'general' | 'accounts' | 'projects' | 'commandLine' | 'about';
export type ChatMode = 'terminal' | 'chat' | 'split';
export type PanelTab = 'changes' | 'files' | 'plan' | 'tasks' | 'usage';

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  'general',
  'accounts',
  'projects',
  'commandLine',
  'about',
];
export const CHAT_MODES: readonly ChatMode[] = ['terminal', 'chat', 'split'];
export const PANEL_TABS: readonly PanelTab[] = ['changes', 'files', 'plan', 'tasks', 'usage'];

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
  chatMode = $state<ChatMode>('terminal');
  /** A terminal has keyboard focus: its keys belong to the PTY (brief 8.7). */
  terminalFocused = $state(false);
  panelOpen = $state(false);
  panelTab = $state<PanelTab>('changes');
  expanded = new SvelteSet<ProjectId>();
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
    this.expanded.add(projectId);
  }

  toggleExpanded(id: ProjectId): void {
    if (this.expanded.has(id)) this.expanded.delete(id);
    else this.expanded.add(id);
  }
}
