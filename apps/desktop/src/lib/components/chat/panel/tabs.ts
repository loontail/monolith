// The chat panel's tab views (W2-00b): one entry per PANEL_TABS id (stores/ui.svelte.ts),
// enforced by the type. A new tab is its component here and its id and label there.

import type { Component } from 'svelte';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import type { PanelTab } from '$lib/stores/ui.svelte';
import ChangesTab from './ChangesTab.svelte';
import TodosTab from './TodosTab.svelte';
import UsageTab from './UsageTab.svelte';

export interface PanelTabProps {
  session: LiveSession | undefined;
  /** The chat's working folder, for relative paths. */
  cwd: string | null;
}

export const PANEL_TAB_VIEWS: Readonly<Record<PanelTab, Component<PanelTabProps>>> = {
  changes: ChangesTab,
  todos: TodosTab,
  usage: UsageTab,
};
