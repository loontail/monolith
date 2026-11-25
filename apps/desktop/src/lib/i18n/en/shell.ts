// English UI strings for the window (docs/design/redesign/shell.md 5.7): tabs, panels, keys and
// commands. No string here names another account or an account action but "Link an AI account".

import { area } from './area';

// The key prefixes this area owns.
export const shell = area(['shell.'], {
  // The tab strip (2.3).
  'shell.tab.new': 'New chat',
  'shell.tab.inbox': 'Inbox',
  'shell.tab.git': 'Git: {project}',
  'shell.tab.newPage': 'New tab',
  'shell.tab.untitled': 'Untitled',
  'shell.tab.plan': 'Plan',
  'shell.tab.tip': '{title}, {project}',
  'shell.tab.docGone': 'This chat is gone.',

  // The side bar (2.5).
  'shell.side.loading': 'Loading…',
  'shell.side.failed': 'Chats and projects could not be read',
  'shell.side.again': 'Try again',

  // The right panel (2.6).
  'shell.panel.agents': 'Agents',
  'shell.panel.changes': 'Changes',
  'shell.panel.files': 'Files',
  'shell.panel.context': 'Context',
  'shell.panel.noChat': 'No chat is open.',
  'shell.panel.noProject': 'No project is open.',

  // The + menu (2.4).
  'shell.plus.project': 'Project',

  // Settings, Keyboard (2.14): the words of the picture.
  'shell.key.newChat': 'New chat',
  'shell.key.search': 'Search',
  'shell.key.leftSide': 'Left side',
  'shell.key.rightSide': 'Right side',
  'shell.key.terminal': 'Terminal',
  'shell.key.git': 'Git',
  'shell.key.browser': 'Browser',
  'shell.key.findFile': 'Find a file',
  'shell.key.nextNeedsYou': 'Next chat that needs you',
  'shell.key.send': 'Send',
  'shell.key.newLine': 'New line',
  'shell.key.allow': 'Allow once',
  'shell.key.deny': 'Deny',
  'shell.key.stop': 'Stop',

  // The commands of Search (2.9).
  'shell.command.inbox': 'Inbox',
  'shell.command.findInFiles': 'Find in files',
  'shell.command.sideBar': 'Hide or show the sidebar',
  'shell.command.addProject': 'Add project',
  'shell.command.settings': 'Settings',
  'shell.command.themeBlack': 'Theme: Black',
  'shell.command.themeFog': 'Theme: Fog',
  'shell.command.themeSystem': 'Theme: System',
  'shell.command.linkAccount': 'Link an AI account',
  'shell.command.closeTab': 'Close tab',
  'shell.command.reopenTab': 'Reopen closed tab',
  'shell.command.openLogs': 'Open logs',
  'shell.command.quit': 'Quit Monolith',

  // Git, until its area draws the tab (GT-2).
  'shell.git.loading': 'Looking for a repository…',
  'shell.git.failed': 'Git could not read the project: {reason}',
  'shell.git.none': 'No repository in this folder',
  'shell.git.again': 'Try again',
  'shell.git.repositories': 'Repository',
});
