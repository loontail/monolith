// The commands Search lists. An area adds its own here;
// one that does not apply now is not listed. No command names or offers another account.

import type { IconComponent } from '@monolith/design-system';
import {
  Bell,
  BottomPanel,
  File,
  FileSearch,
  FolderPlus,
  Git,
  Globe,
  Inbox,
  LogOut,
  Moon,
  Plug,
  Replace,
  ScrollText,
  Shield,
  SideBar,
  Sliders,
  SquarePen,
  Sun,
  SunMoon,
  TriangleAlert,
  Undo2,
  UserPlus,
  X,
} from '@monolith/design-system/icons';
import { GIT_COMMANDS } from '$lib/git/commands';
import { ADD_GIT_PROFILE, profileCommands } from '$lib/git-profiles/commands';
import { i18n, type MessageKey, type Params } from '$lib/i18n/index.svelte';
import type { ActionId } from '$lib/keys/actions';
import { call, runtime } from '$lib/runtime';
import { app, attention, browser, layout, linkAccount, settings, ui } from '$lib/stores';
import type { ColumnId } from '$lib/stores/layout.svelte';
import type { ThemeSetting } from '@monolith/design-system/theme';
import { filesPanel } from '$lib/workspace/filesPanel.svelte';
import { addProject, findFile, openGit, openLogs, runAction, toggleSideBar } from './actions';
import { EXTRAS, PANELS } from './registry';

export interface Command {
  readonly id: string;
  readonly label: MessageKey;
  /** What the label's placeholders are filled with (a profile's name). */
  readonly params?: Params;
  readonly icon: IconComponent;
  /** The action whose chord its row shows. */
  readonly action?: ActionId;
  /** Other words it is found by. */
  readonly words?: string;
  /** It applies now; without it, always. */
  shown?(): boolean;
  run(): void;
}

/** The panes that have keys of their own. */
const PANEL_KEYS: Readonly<Partial<Record<ColumnId, ActionId>>> = { files: 'filesPanel' };

const theme = (id: ThemeSetting, label: MessageKey, icon: IconComponent): Command => ({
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
    // The side bar's New chat row's sign.
    icon: SquarePen,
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
    run: () => filesPanel.findIn(),
  },
  {
    id: 'replace-in-files',
    label: 'shell.command.replaceInFiles',
    icon: Replace,
    action: 'replaceInFiles',
    words: 'search text',
    shown: () => layout.projectId !== null,
    run: () => filesPanel.findIn({ replace: true }),
  },
  {
    id: 'problems',
    label: 'shell.command.problems',
    icon: TriangleAlert,
    action: 'problems',
    words: 'errors warnings diagnostics',
    shown: () => layout.projectId !== null,
    run: () => filesPanel.show('problems'),
  },
  {
    id: 'git',
    label: 'shell.key.git',
    icon: Git,
    action: 'git',
    words: 'commit branch history',
    shown: () => app.projects.length > 0,
    run: () => openGit(),
  },
  ...GIT_COMMANDS,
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
    icon: BottomPanel,
    action: 'terminal',
    words: 'shell console',
    run: () => layout.toggleTerminal(),
  },
  {
    id: 'side-bar',
    label: 'shell.command.sideBar',
    icon: SideBar,
    action: 'leftSide',
    run: toggleSideBar,
  },
  ...PANELS.map((panel): Command => {
    const action = PANEL_KEYS[panel.id];
    return {
      id: `panel-${panel.id}`,
      label: panel.label,
      icon: panel.icon,
      words: 'panel',
      ...(action ? { action } : {}),
      // Not beside New chat, which has no chat yet, for a chat's own panel.
      shown: () => layout.available(panel.id),
      // As its keys do.
      run: () => (action ? void runAction(action) : layout.openPanel(panel.id)),
    };
  }),
  // A tab's own panes, only beside it.
  ...Object.values(EXTRAS).map((panel): Command => ({
    id: `panel-${panel.id}`,
    label: panel.label,
    icon: panel.icon,
    words: 'panel git',
    shown: () => layout.fits(panel.id),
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
    icon: Sliders,
    action: 'settings',
    run: () => ui.openSettings(),
  },
  {
    id: 'settings-tools',
    label: 'tools.command',
    icon: Plug,
    words: 'mcp servers skills plugins hooks extensions',
    run: () => ui.openSettings('tools'),
  },
  {
    id: 'settings-permissions',
    label: 'permissions.command',
    icon: Shield,
    words: 'rules allow ask deny',
    run: () => ui.openSettings('permissions'),
  },
  theme('dark', 'shell.command.themeDusk', Moon),
  theme('light', 'shell.command.themeFog', Sun),
  theme('system', 'shell.command.themeSystem', SunMoon),
  ADD_GIT_PROFILE,
  {
    id: 'link-account',
    label: 'shell.command.linkAccount',
    icon: UserPlus,
    words: 'sign in add',
    run: () => linkAccount(),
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
    icon: Undo2,
    action: 'reopenTab',
    shown: () => layout.closed.length > 0,
    run: () => layout.reopen(),
  },
  { id: 'open-logs', label: 'shell.command.openLogs', icon: ScrollText, run: () => void openLogs() },
  {
    id: 'quit',
    label: 'shell.command.quit',
    icon: LogOut,
    words: 'exit close',
    // Closing the window may only hide it; this ends the app, as the tray menu's Quit.
    run: () => void call(() => runtime().lifetime.requestQuit()),
  },
];

/** The commands that apply now, with one for each Git profile. */
export function shownCommands(): readonly Command[] {
  return [...COMMANDS.filter((command) => command.shown?.() ?? true), ...profileCommands()];
}

/** A command's label as it is shown and found (a profile's command names the profile). */
export const commandLabel = (command: Command): string => i18n.t(command.label, command.params);
