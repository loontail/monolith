// English UI strings for the window: tabs, panels, keys and
// commands. No string here names another account or an account action but "Link an AI account".

import { area } from './area';

// The key prefixes this area owns.
export const shell = area(['shell.'], {
  // The tab strip.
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
  'shell.tab.more': '+{count}',
  'shell.tab.allMore': 'All tabs, {count} out of view',
  'shell.tab.files': 'Files',
  'shell.tab.pages': 'Git and browser',
  'shell.tab.closeSaved': 'Close saved tabs',
  'shell.tab.menu': 'Tab',
  'shell.tab.close': 'Close',
  'shell.tab.closeOthers': 'Close others',
  'shell.tab.closeRight': 'Close to the right',
  'shell.tab.copyPath': 'Copy path',
  'shell.tab.notCopied': 'The path could not be copied.',

  // The title bar.
  'shell.window.side': 'Hide or show the sidebar',
  'shell.window.terminal': 'Terminal',
  'shell.window.terminalSize': 'Height of the terminal',

  // The side bar.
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

  // The right panel.
  'shell.panel.agents': 'Agents',
  'shell.panel.changes': 'Changes',
  'shell.panel.files': 'Files',
  'shell.panel.context': 'Context',
  'shell.panel.buttons': 'Panels',
  'shell.panel.resize': 'Width of the panel',
  'shell.panel.noChat': 'No chat is open.',
  'shell.panel.noProject': 'No project is open.',

  // The terminal panel.
  'shell.terminal.tabs': 'Terminals',
  'shell.terminal.new': 'New terminal',
  'shell.terminal.close': 'Close',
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
  'shell.terminal.setup': 'Setup, {project}',
  'shell.terminal.loadFailed': 'The terminal could not be loaded.',

  // The + menu.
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

  // The chat's header (its menu's items are the lifecycle's).
  'shell.chat.title': 'Chat title',
  'shell.chat.menu': 'Chat menu',
  'shell.chat.worktreeRemoved': 'The worktree was removed',
  // A fork that still has its parent's title.
  'shell.chat.fork': 'Fork of {title}',
  'shell.chat.forkNumber': 'Fork {n} of {title}',

  // Settings, Keyboard: the words of the picture.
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

  // What New chat cannot start without.
  'shell.first.label': 'First steps',
  'shell.first.program': 'No agent program is installed',
  'shell.first.old': 'Claude Code {version}, needs {required}',
  'shell.first.broken': 'Claude Code cannot be used: {problem}',
  'shell.first.link': 'Link',
  'shell.first.project': 'Add a project',
  'shell.first.add': 'Add',

  // Problems of the app: the strip over the content, and Settings, About.
  'shell.problem.start': 'Monolith could not start',
  'shell.problem.unreachable': 'The app core does not answer.',
  'shell.problem.storageFailed': 'The database could not be opened. Chats and settings are not kept.',
  'shell.problem.settingsNotSaved': 'Settings are kept until Monolith closes.',
  'shell.problem.notSaved': 'A setting could not be saved: {message}',
  'shell.problem.foldersNotProtected': 'Some data folders could not be locked to your Windows account.',
  'shell.problem.loggingDegraded': 'The log file could not be opened.',
  'shell.problem.databaseUnavailable': 'The database is not available, so chats cannot be stored.',
  'shell.problem.bridgeUnavailable': 'The local bridge did not start, so chats cannot start.',
  'shell.problem.identityUnavailable': 'The sign-ins of accounts cannot be checked: {detail}',
  'shell.problem.bundledConptyMissing':
    'The bundled console host is missing. Terminals use the one built into Windows.',
  'shell.problem.relayMissing':
    "Monolith's SSH prompt is missing. Git's own window asks for passphrases, and new hosts are refused.",
  'shell.problem.relayNotInstalled': "Monolith's SSH prompt could not be installed: {detail}",
  'shell.problem.providerVariablesIgnored':
    'Provider variables in your environment are not passed to chats: {detail}',
  'shell.problem.parentSessionMarkers':
    'Monolith was started from inside a Claude Code session. Its markers are removed for chats.',
  'shell.problem.devCliOverride': 'Debug override: chats run {detail} instead of the installed CLI.',
  'shell.problem.devCliOverrideRefused':
    'Debug override refused: {detail} is not the workspace-built fake-claude, so chats run the installed CLI.',
  'shell.problem.devFakeKnobs': 'Debug override, fake-claude knobs: {detail}',
  'shell.problem.devElicitationHookOff':
    'Debug override: chats load no Elicitation hook. MCP requests for input come on the chat itself.',
  'shell.problem.other': 'Runtime warning {code}: {detail}',

  // Search and its commands.
  'shell.search.title': 'Search',
  'shell.search.placeholder': 'Search chats, files, commands and settings',
  'shell.search.scope': 'Search in',
  'shell.search.all': 'All',
  'shell.search.chats': 'Chats',
  'shell.search.files': 'Files',
  'shell.search.commands': 'Commands',
  'shell.search.settings': 'Settings',
  'shell.search.archived': 'Archived',
  'shell.search.messagesFailed': 'Messages could not be searched',
  'shell.search.findInFiles': 'Find “{text}” in files',
  'shell.command.inbox': 'Inbox',
  'shell.command.findInFiles': 'Find in files',
  'shell.command.replaceInFiles': 'Replace in files',
  'shell.command.problems': 'Problems',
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
});
