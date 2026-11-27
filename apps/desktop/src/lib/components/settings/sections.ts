// The Settings window's menu (docs/design/redesign/accounts-settings.md 2.1, 5.1): the sections it
// lists, in its order and groups, and what each shows. A page loads when it is first opened. An area
// that draws its page replaces one line here; a section is listed once it has one. Until then the
// sections of areas that are not drawn anew host what they had.

import type { Component } from 'svelte';
import {
  Book,
  Branch,
  Folder,
  Globe,
  Menu,
  Plug,
  Shield,
  Sliders,
  Sparkle,
  Sun,
  Terminal,
  Users,
} from '$lib/components/ui/icons';
import type { IconComponent } from '$lib/components/ui';
import type { MessageKey } from '$lib/i18n/index.svelte';
import { SETTINGS_SECTIONS, type SettingsSection } from '$lib/settings/sections';

export interface SettingsEntry {
  readonly id: SettingsSection;
  /** Groups stand apart in the menu. */
  readonly group: 0 | 1 | 2 | 3;
  readonly icon: IconComponent;
  readonly label: MessageKey;
  readonly view: () => Promise<{ default: Component }>;
}

/** The icon of every section, listed or not (Search shows them too). */
export const SETTINGS_ICONS: Readonly<Record<SettingsSection, IconComponent>> = {
  general: Sliders,
  appearance: Sun,
  keyboard: Menu,
  aiAccounts: Sparkle,
  gitProfiles: Branch,
  browserProfiles: Users,
  projects: Folder,
  tools: Plug,
  permissions: Shield,
  editor: Terminal,
  browser: Globe,
  about: Book,
};

const VIEWS: Readonly<Partial<Record<SettingsSection, Pick<SettingsEntry, 'group' | 'label' | 'view'>>>> = {
  general: {
    group: 0,
    label: 'settings.nav.general',
    view: () => import('./general/GeneralPage.svelte'),
  },
  appearance: {
    group: 0,
    label: 'settings.nav.appearance',
    view: () => import('./AppearancePage.svelte'),
  },
  keyboard: {
    group: 0,
    label: 'settings.nav.keyboard',
    view: () => import('./KeyboardPage.svelte'),
  },
  aiAccounts: {
    group: 1,
    label: 'settings.nav.aiAccounts',
    view: () => import('./accounts/AccountsPage.svelte'),
  },
  gitProfiles: {
    group: 1,
    label: 'settings.nav.gitProfiles',
    view: () => import('../git-profiles/GitProfilesPage.svelte'),
  },
  browserProfiles: {
    group: 1,
    label: 'settings.nav.browserProfiles',
    view: () => import('./browser/ProfilesPage.svelte'),
  },
  projects: {
    group: 2,
    label: 'settings.nav.projects',
    view: () => import('./projects/ProjectsPage.svelte'),
  },
  tools: {
    group: 2,
    label: 'settings.nav.tools',
    view: () => import('./hosted/ToolsHost.svelte'),
  },
  permissions: {
    group: 2,
    label: 'settings.nav.permissions',
    view: () => import('./permissions/PermissionsPage.svelte'),
  },
  editor: {
    group: 3,
    label: 'settings.nav.editor',
    view: () => import('./editor/EditorPage.svelte'),
  },
  browser: {
    group: 3,
    label: 'settings.nav.browser',
    view: () => import('./browser/BrowserPage.svelte'),
  },
  about: {
    group: 3,
    label: 'settings.nav.about',
    view: () => import('./AboutPage.svelte'),
  },
};

/** The listed sections, in the order of the menu. */
export const SETTINGS: readonly SettingsEntry[] = SETTINGS_SECTIONS.flatMap((id) => {
  const view = VIEWS[id];
  return view ? [{ id, icon: SETTINGS_ICONS[id], ...view }] : [];
});

/** What a section shows; one that is not listed shows the first. */
export function entryOf(id: SettingsSection): SettingsEntry {
  return SETTINGS.find((entry) => entry.id === id) ?? (SETTINGS[0] as SettingsEntry);
}
