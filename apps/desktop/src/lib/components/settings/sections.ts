// The Settings dialog's section views (W2-00b): one entry per SETTINGS_SECTIONS id
// (stores/ui.svelte.ts), enforced by the type. A new section is its component and icon here
// and its id and label there.

import FolderOpen from '@lucide/svelte/icons/folder-open';
import Bell from '@lucide/svelte/icons/bell';
import Braces from '@lucide/svelte/icons/braces';
import Globe from '@lucide/svelte/icons/globe';
import Info from '@lucide/svelte/icons/info';
import MessageSquare from '@lucide/svelte/icons/message-square';
import ShieldCheck from '@lucide/svelte/icons/shield-check';
import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
import SquareTerminal from '@lucide/svelte/icons/square-terminal';
import TerminalIcon from '@lucide/svelte/icons/terminal';
import Users from '@lucide/svelte/icons/users';
import type { Component } from 'svelte';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type { SettingsSection } from '$lib/stores/ui.svelte';
import AccountsSection from '../accounts/AccountsSection.svelte';
import BrowserSection from '../browser/BrowserSection.svelte';
import PermissionsSection from '../permissions/PermissionsSection.svelte';
import AboutSection from './AboutSection.svelte';
import ChatsSection from './ChatsSection.svelte';
import CliSection from './CliSection.svelte';
import GeneralSection from './GeneralSection.svelte';
import LanguagesSection from './languages/LanguagesSection.svelte';
import NotificationsSection from './NotificationsSection.svelte';
import ProjectsSection from './ProjectsSection.svelte';
import TerminalSection from './TerminalSection.svelte';

export interface SettingsSectionView {
  icon: Component<{ class?: string }>;
  /** The heading above the section (About has its own). */
  heading?: { title: MessageKey; body?: MessageKey };
  component: Component;
}

export const SETTINGS_SECTION_VIEWS: Readonly<Record<SettingsSection, SettingsSectionView>> = {
  general: { icon: SlidersHorizontal, heading: { title: 'settings.general' }, component: GeneralSection },
  chats: {
    icon: MessageSquare,
    heading: { title: 'settings.chats', body: 'settings.chats.body' },
    component: ChatsSection,
  },
  notifications: {
    icon: Bell,
    heading: { title: 'attention.section', body: 'attention.section.body' },
    component: NotificationsSection,
  },
  accounts: {
    icon: Users,
    heading: { title: 'settings.accounts', body: 'settings.accounts.body' },
    component: AccountsSection,
  },
  projects: {
    icon: FolderOpen,
    heading: { title: 'settings.projects', body: 'settings.projects.body' },
    component: ProjectsSection,
  },
  terminal: {
    icon: TerminalIcon,
    heading: { title: 'settings.terminal', body: 'settings.terminal.body' },
    component: TerminalSection,
  },
  browser: {
    icon: Globe,
    heading: { title: 'browser.section', body: 'browser.section.body' },
    component: BrowserSection,
  },
  commandLine: {
    icon: SquareTerminal,
    heading: { title: 'settings.commandLine', body: 'settings.cli.body' },
    component: CliSection,
  },
  languageServers: {
    icon: Braces,
    heading: { title: 'lsp.section', body: 'lsp.section.body' },
    component: LanguagesSection,
  },
  permissions: {
    icon: ShieldCheck,
    heading: { title: 'permissions.section', body: 'permissions.section.body' },
    component: PermissionsSection,
  },
  about: { icon: Info, component: AboutSection },
};
