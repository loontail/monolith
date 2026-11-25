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
  'shell.tab.untitledMore': 'Untitled {n}',
  'shell.tab.plan': 'Plan',
  'shell.tab.tip': '{title}, {project}',
  'shell.tab.docGone': 'This chat is gone.',
  'shell.tab.list': 'Open tabs',
  'shell.tab.all': 'All tabs',
  'shell.tab.menu': 'Tab',
  'shell.tab.close': 'Close',
  'shell.tab.closeNamed': 'Close {name}',
  'shell.tab.closeOthers': 'Close others',
  'shell.tab.closeRight': 'Close to the right',
  'shell.tab.copyPath': 'Copy path',
  'shell.tab.notCopied': 'The path could not be copied.',

  // The title bar (2.2).
  'shell.window.side': 'Hide or show the sidebar',
  'shell.window.terminal': 'Terminal',
  'shell.window.terminalSize': 'Height of the terminal',

  // The side bar (2.5).
  'shell.side.label': 'Sidebar',
  'shell.side.inbox': 'Inbox',
  'shell.side.inboxOne': 'Inbox, 1 chat needs you',
  'shell.side.inboxCount': 'Inbox, {count} chats need you',
  'shell.side.projects': 'Projects',
  'shell.side.addProject': 'Add project',
  'shell.side.noChats': 'No chats yet',
  'shell.side.missing': 'Folder not found',
  'shell.side.showFewer': 'Show fewer',
  'shell.side.failed': 'Chats and projects could not be read',
  'shell.side.settings': 'Settings',

  // The right panel (2.6).
  'shell.panel.agents': 'Agents',
  'shell.panel.changes': 'Changes',
  'shell.panel.files': 'Files',
  'shell.panel.context': 'Context',
  'shell.panel.buttons': 'Panels',
  'shell.panel.resize': 'Width of the panel',
  'shell.panel.noChat': 'No chat is open.',
  'shell.panel.noProject': 'No project is open.',

  // The terminal panel (2.8).
  'shell.terminal.tabs': 'Terminals',
  'shell.terminal.new': 'New terminal',
  'shell.terminal.close': 'Close',
  'shell.terminal.closeNamed': 'Close {name}',
  'shell.terminal.starting': 'Starting {shell}…',
  'shell.terminal.ended': '{shell} ended with code {code}.',
  'shell.terminal.endedNoCode': '{shell} ended.',
  'shell.terminal.failed': '{shell} did not start: {message}',
  'shell.terminal.restart': 'Restart',
  'shell.terminal.folderGone': 'The folder is gone, so this terminal is in your home folder.',
  'shell.terminal.noShell': 'No shell was found',
  'shell.terminal.settings': 'Editor and terminal',
  'shell.terminal.powershell': 'PowerShell',
  'shell.terminal.cmd': 'Command Prompt',
  'shell.terminal.gitBash': 'Git Bash',
  'shell.terminal.wsl': 'WSL',
  'shell.terminal.unknown': 'Shell',

  // The + menu (2.4).
  'shell.plus.open': 'Open',
  'shell.plus.file': 'File',
  'shell.plus.project': 'Project',
  'shell.plus.noProjects': 'No projects yet',
  'shell.plus.find': 'Find a file',
  'shell.plus.newFile': 'New file',
  'shell.plus.looking': 'Looking for files…',
  'shell.plus.noMatch': 'No file matches',
  'shell.plus.failed': 'The files could not be read.',
  'shell.plus.goToLine': 'Go to line {line}',
  'shell.plus.typeLine': 'Type a line number',
  'shell.plus.noScreen': 'No file is on screen',
  'shell.plus.noSymbols': 'No symbol matches',

  // An unsaved new file, until the editor takes it (FE-3).
  'shell.untitled.name': 'Name',
  'shell.untitled.discardTitle': 'Discard the new file?',
  'shell.untitled.discardText': 'The text of {names} is in no file.',
  'shell.untitled.discard': 'Discard',

  // The chat's header (2.1a), until CH-4 draws its menu.
  'shell.chat.title': 'Chat title',
  'shell.chat.menu': 'Chat menu',
  'shell.chat.details': 'Session details',
  'shell.chat.worktreeRemoved': 'The worktree was removed',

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
