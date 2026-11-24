// The chat panel's tab views (W2-00b): one entry per PANEL_TABS id (stores/ui.svelte.ts),
// enforced by the type. A new tab is its component here and its id and label there. A tab
// with a `PANEL_TAB_SHOWN` entry is listed only while it has something to show (ux-patterns
// §2 item 5, ui-v2 R1: no empty teasers).

import type { Component } from 'svelte';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import type { PanelTab } from '$lib/stores/ui.svelte';
import ActivityTab from '../../activity/ActivityTab.svelte';
import ExtensionsTab from '../../extensions/ExtensionsTab.svelte';
import PermissionsTab from '../../permissions/PermissionsTab.svelte';
import ChangesTab from './ChangesTab.svelte';
import FoldersTab from './FoldersTab.svelte';
import PlanTab from './PlanTab.svelte';
import TodosTab from './TodosTab.svelte';
import UsageTab from './UsageTab.svelte';

export interface PanelTabProps {
  session: LiveSession | undefined;
  /** The chat's working folder, for relative paths. */
  cwd: string | null;
}

export const PANEL_TAB_VIEWS: Readonly<Record<PanelTab, Component<PanelTabProps>>> = {
  activity: ActivityTab,
  changes: ChangesTab,
  todos: TodosTab,
  usage: UsageTab,
  extensions: ExtensionsTab,
  permissions: PermissionsTab,
  plan: PlanTab,
  folders: FoldersTab,
};

/** Tabs listed only while the chat has something for them; the others are always listed. */
export const PANEL_TAB_SHOWN: Readonly<
  Partial<Record<PanelTab, (session: LiveSession | undefined) => boolean>>
> = {
  plan: (session) => !!session?.timeline.plan,
  // W3-01c: the checklist lives in the Activity tab; this tab only while there is one.
  todos: (session) => (session?.timeline.todos.length ?? 0) > 0,
  folders: (session) => (session?.options.addDirs?.length ?? 0) > 0,
};

/** The tabs the panel lists for a chat, in order. */
export function shownTabs<T extends { id: PanelTab }>(
  tabs: readonly T[],
  session: LiveSession | undefined,
): T[] {
  return tabs.filter((tab) => PANEL_TAB_SHOWN[tab.id]?.(session) ?? true);
}
