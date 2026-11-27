// The sections of the Settings window (docs/design/redesign/accounts-settings.md A14, 2.1), in the
// order of its menu, by the ids links, Search and the remembered section use. What each shows is in
// components/settings/sections.ts; the components stay out of the stores, which they import.

import type { ProjectId } from '$lib/ipc/client';

export const SETTINGS_SECTIONS = [
  'general',
  'appearance',
  'keyboard',
  'aiAccounts',
  'gitProfiles',
  'browserProfiles',
  'projects',
  'tools',
  'permissions',
  'editor',
  'browser',
  'about',
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export const isSection = (value: unknown): value is SettingsSection =>
  (SETTINGS_SECTIONS as readonly unknown[]).includes(value);

/** What Settings opens at inside a section. */
export interface SettingsFocus {
  /** A row (`data-setting-row`): it is scrolled to, focused and lit for a moment. */
  row?: string;
  account?: string;
  project?: ProjectId;
  gitProfile?: string;
  dialog?: 'linkAccount' | 'newGitProfile' | 'connectHost';
}
