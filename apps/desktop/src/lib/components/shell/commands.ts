// The commands Search lists (docs/design/redesign/shell.md 2.9, 5.5). An area adds its own here;
// one that does not apply now is not listed. No command names or offers another account.

import Bell from '@lucide/svelte/icons/bell-ring';
import CornerUpLeft from '@lucide/svelte/icons/corner-up-left';
import File from '@lucide/svelte/icons/file';
import FileSearch from '@lucide/svelte/icons/file-search';
import FolderPlus from '@lucide/svelte/icons/folder-plus';
import GitBranch from '@lucide/svelte/icons/git-branch';
import Globe from '@lucide/svelte/icons/globe';
import Inbox from '@lucide/svelte/icons/inbox';
import LogOut from '@lucide/svelte/icons/log-out';
import Moon from '@lucide/svelte/icons/moon';
import PanelBottom from '@lucide/svelte/icons/panel-bottom';
import PanelLeft from '@lucide/svelte/icons/panel-left';
import Plus from '@lucide/svelte/icons/plus';
import ScrollText from '@lucide/svelte/icons/scroll-text';
import Settings from '@lucide/svelte/icons/settings';
import Shield from '@lucide/svelte/icons/shield';
import Sun from '@lucide/svelte/icons/sun';
import SunMoon from '@lucide/svelte/icons/sun-moon';
import UserPlus from '@lucide/svelte/icons/user-plus';
import X from '@lucide/svelte/icons/x';
import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
import { api } from '$lib/ipc/client';
import type { ActionId } from '$lib/keys/actions';
import { call, runtime } from '$lib/runtime';
import { addAccount, app, attention, browser, layout, notices, projects, settings, ui } from '$lib/stores';
import type { ThemeSetting } from '$lib/theme.svelte';
import { findFile, openGit } from './actions';
import { PANELS, type Icon } from './registry';

export interface Command {
  readonly id: string;
  readonly label: MessageKey;
  readonly icon: Icon;
  /** The action whose chord its row shows. */
  readonly action?: ActionId;
  /** Other words it is found by. */
  readonly words?: string;
  /** It applies now; without it, always. */
  shown?(): boolean;
  run(): void;
}

async function openLogs(): Promise<void> {
  try {
    const result = await api.openLogsFolder();
    if (result.status === 'error') notices.push('error', result.error.message);
  } catch (e) {
    notices.push('error', e instanceof Error ? e.message : String(e));
  }
}

async function addProject(): Promise<void> {
  const added = await projects.addFromPicker();
  if (!added) return;
  if (!ui.expanded.has(added.id)) ui.toggleExpanded(added.id);
  if (layout.active.kind === 'new') ui.composerProjectId = added.id;
}

const theme = (id: ThemeSetting, label: MessageKey, icon: Icon): Command => ({
  id: `theme-${id}`,
  label,
  icon,
  words: 'theme appearance colours dark light',
  run: () => void settings.set('ui.theme', id),
});

export const COMMANDS: readonly Command[] = [
  {
    id: 'new-chat',
    label: 'shell.key.newChat',
    icon: Plus,
    action: 'newChat',
    run: () => ui.newChat(),
  },
  { id: 'inbox', label: 'shell.command.inbox', icon: Inbox, run: () => ui.openInbox() },
  {
    id: 'next-needs-you',
    label: 'shell.key.nextNeedsYou',
    icon: Bell,
    action: 'nextNeedsYou',
    run: () => attention.openNext(),
  },
  {
    id: 'find-file',
    label: 'shell.key.findFile',
    icon: File,
    action: 'findFile',
    words: 'open go to',
    shown: () => app.projects.length > 0,
    run: () => findFile(),
  },
  {
    id: 'find-in-files',
    label: 'shell.command.findInFiles',
    icon: FileSearch,
    action: 'findInFiles',
    words: 'search text',
    shown: () => layout.projectId !== null,
    run: () => layout.openPanel('files', { find: '' }),
  },
  {
    id: 'git',
    label: 'shell.key.git',
    icon: GitBranch,
    action: 'git',
    words: 'commit branch history',
    shown: () => app.projects.length > 0,
    run: () => openGit(),
  },
  {
    id: 'browser',
    label: 'shell.key.browser',
    icon: Globe,
    action: 'browser',
    words: 'web page',
    run: () => void browser.newTab(),
  },
  {
    id: 'terminal',
    label: 'shell.key.terminal',
    icon: PanelBottom,
    action: 'terminal',
    words: 'shell console',
    run: () => layout.toggleTerminal(),
  },
  {
    id: 'side-bar',
    label: 'shell.command.sideBar',
    icon: PanelLeft,
    action: 'leftSide',
    run: () => layout.setSideBar(!layout.sideBar),
  },
  ...PANELS.map((panel): Command => ({
    id: `panel-${panel.id}`,
    label: panel.label,
    icon: panel.icon,
    words: 'panel',
    run: () => layout.openPanel(panel.id),
  })),
  {
    id: 'add-project',
    label: 'shell.command.addProject',
    icon: FolderPlus,
    words: 'folder',
    run: () => void addProject(),
  },
  {
    id: 'settings',
    label: 'shell.command.settings',
    icon: Settings,
    action: 'settings',
    run: () => ui.openSettings(),
  },
  {
    id: 'settings-permissions',
    label: 'permissions.command',
    icon: Shield,
    words: 'rules allow ask deny',
    run: () => ui.openSettings('permissions'),
  },
  theme('dark', 'shell.command.themeBlack', Moon),
  theme('light', 'shell.command.themeFog', Sun),
  theme('system', 'shell.command.themeSystem', SunMoon),
  {
    id: 'link-account',
    label: 'shell.command.linkAccount',
    icon: UserPlus,
    words: 'sign in add',
    run: addAccount,
  },
  {
    id: 'close-tab',
    label: 'shell.command.closeTab',
    icon: X,
    action: 'closeTab',
    shown: () => layout.closable(layout.active.id),
    run: () => layout.close(layout.active.id),
  },
  {
    id: 'reopen-tab',
    label: 'shell.command.reopenTab',
    icon: CornerUpLeft,
    action: 'reopenTab',
    shown: () => layout.set.closed.length > 0,
    run: () => layout.reopen(),
  },
  { id: 'open-logs', label: 'shell.command.openLogs', icon: ScrollText, run: () => void openLogs() },
  {
    id: 'quit',
    label: 'shell.command.quit',
    icon: LogOut,
    words: 'exit close',
    // Closing the window may only hide it (ADR 0027); this ends the app, as the tray menu's Quit.
    run: () => void call(() => runtime().lifetime.requestQuit()),
  },
];

/** The commands that apply now. */
export function shownCommands(): readonly Command[] {
  return COMMANDS.filter((command) => command.shown?.() ?? true);
}

/** Every word occurs in a command's label or its other words. */
export function matchesCommand(command: Command, words: readonly string[]): boolean {
  const text = `${i18n.t(command.label)} ${command.words ?? ''}`.toLocaleLowerCase();
  return words.every((word) => text.includes(word));
}
