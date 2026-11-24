// English UI strings for the window shell: title bar, Inbox, warnings, palette, links, About, quit.

import { area } from './area';

// The key prefixes this area owns.
export const app = area(
  [
    'app.',
    'window.',
    'titlebar.',
    'inbox.',
    'warnings.',
    'warning.',
    'palette.',
    'cmd.',
    'link.',
    'about.',
    'quit.',
    'common.',
  ],
  {
    'app.name': 'Dardanus',
    'app.brand': 'DARDANUS',
    'app.dev': 'DEV',
    'app.devTooltip': 'Debug build {version}',
    'app.devTooltipCli': 'CLI {version}',
    'app.devTooltipNoCli': 'no usable CLI',

    'window.minimize': 'Minimize',
    'window.maximize': 'Maximize',
    'window.restore': 'Restore down',
    'window.close': 'Close',

    'titlebar.showSidebar': 'Show sidebar',
    'titlebar.hideSidebar': 'Hide sidebar',
    'titlebar.search': 'Search…',
    'titlebar.searchLabel': 'Search and commands',
    'titlebar.showPanel': 'Show side panel',
    'titlebar.hidePanel': 'Hide side panel',
    'titlebar.breadcrumb': 'Location',

    'inbox.label': 'Inbox',
    'inbox.labelCount': 'Inbox: {count} waiting',
    'inbox.title': 'Inbox',
    'inbox.empty': 'Nothing needs you right now.',
    'inbox.emptyBody': 'Approvals and questions from your chats show up here.',
    'inbox.waiting': '{count} waiting',

    'warnings.label': 'Warnings ({count})',
    'warnings.title': 'Warnings',
    'warnings.openLogs': 'Open logs folder',

    'warning.settingsNotSaved': 'Settings last until you close Dardanus: the database is not enabled.',
    'warning.storageFailed': 'The database could not be opened; settings last until you close Dardanus.',
    'warning.foldersNotProtected': 'Some data folders could not be locked to your Windows account.',
    'warning.loggingDegraded': 'The log file could not be opened.',
    'warning.saveFailed': 'A setting could not be saved: {message}',
    'warning.backendUnavailable': 'The app core did not answer; showing defaults.',
    'warning.runtime.bridgeUnavailable': 'The local bridge did not start, so chats cannot start.',
    'warning.runtime.relayMissing':
      'dardanus-relay.exe is missing next to Dardanus; chats cannot report that they started.',
    'warning.runtime.bundledConptyMissing':
      'The bundled console host is missing; chats use the one built into Windows, with fewer status reports.',
    'warning.runtime.providerVariablesIgnored':
      'Provider variables in your environment are not passed to chats: {detail}',
    'warning.runtime.parentSessionMarkers':
      'Dardanus was started from inside a Claude Code session; its markers are removed for chats.',
    'warning.runtime.devCliOverride': 'Debug override: chats run {detail} instead of the installed CLI.',
    'warning.runtime.devFakeKnobs': 'Debug override, fake-claude knobs: {detail}',
    'warning.runtime.devElicitationHookOff':
      'Debug override: chats load no Elicitation hook; MCP requests for input come on the chat itself.',
    'warning.runtime.databaseUnavailable': 'The database is not available, so chats cannot be stored.',
    'warning.runtime.other': 'Runtime warning {code}: {detail}',

    'about.tagline': 'A cockpit for coding-agent CLIs.',
    'about.version': 'Version',
    'about.build': 'Build',
    'about.webview': 'WebView2',
    'about.dataFolder': 'Data folder',
    'about.storage': 'Settings storage',
    'about.storage.database': 'Database',
    'about.storage.memory': 'Memory (until the app closes)',
    'about.unknown': 'unknown',
    'about.notice':
      'Dardanus is an independent project, not affiliated with or endorsed by Anthropic or OpenAI. It runs the Claude Code / Codex CLI that you install and sign in to yourself.',
    'about.builtWith': 'Built with',
    'about.license': 'Dardanus: MIT or Apache-2.0. Geist fonts: SIL Open Font License 1.1.',
    'about.openLogs': 'Open logs folder',

    'palette.title': 'Search and commands',
    'palette.placeholder': 'Search chats or type a command',
    'palette.empty': 'Nothing matches.',
    'palette.actions': 'Actions',
    'palette.filters': 'Filters',
    'palette.projects': 'Projects',
    'palette.chats': 'Chats',
    'palette.hintNavigate': 'to move',
    'palette.hintRun': 'to open',
    'palette.hintClose': 'to close',
    'palette.filterHint': 'Filter with account:, state:, is:archived or project:',

    'cmd.newChat': 'New chat',
    'cmd.addProject': 'Add project',
    'cmd.settings': 'Open settings',
    'cmd.toggleSidebar': 'Toggle sidebar',
    'cmd.toggleTerminal': 'Toggle terminal',
    'cmd.theme': 'Theme: {name}',
    'cmd.about': 'About Dardanus',
    'cmd.addAccount': 'Add account…',
    'cmd.filterAccount': 'Chats of {name}',
    'cmd.filterNeedsYou': 'Chats that need you',
    'cmd.filterArchived': 'Archived chats',
    'cmd.filterBackground': 'Background chats',
    'cmd.newChatIn': 'New chat in {name}',

    'link.title': 'Open this link in your browser?',
    'link.body':
      'Dardanus never opens web pages itself. Check the address; it opens in your default browser.',
    'link.site': 'Site',
    'link.address': 'Full address',
    'link.open': 'Open in browser',
    'link.cancel': 'Cancel',
    'link.refused': 'This link cannot be opened: {reason}',
    'link.reason.tooLong': 'it is too long.',
    'link.reason.badCharacters': 'it contains spaces, control or invisible characters.',
    'link.reason.malformed': 'it is not a web address.',
    'link.reason.scheme': 'only http and https addresses open.',
    'link.reason.noHost': 'it has no site name.',
    'link.reason.credentials': 'it carries a user name or password.',
    'link.openFailed': 'The browser could not be started: {message}',

    'quit.title': 'Quit Dardanus?',
    'quit.body':
      'These chats are still running. Stopping them ends each one the way its terminal would, then Dardanus closes.',
    'quit.untitled': 'Untitled chat',
    'quit.stop': 'Stop them and quit',
    'quit.stopping': 'Stopping…',

    'common.dismiss': 'Dismiss',
    'common.cancel': 'Cancel',
    'common.save': 'Save',
    'common.close': 'Close',
  },
);
