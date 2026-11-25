// English UI strings for the window shell: title bar, Inbox, warnings, palette, links, About.

import { area } from './area';

// The key prefixes this area owns.
export const app = area(
  ['app.', 'window.', 'titlebar.', 'inbox.', 'warnings.', 'warning.', 'palette.', 'cmd.', 'link.', 'common.'],
  {
    'app.name': 'Monolith',
    'app.brand': 'Monolith',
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
    'titlebar.searchLabel': 'Search and commands',
    'titlebar.showPanel': 'Show side panel',
    'titlebar.hidePanel': 'Hide side panel',

    'inbox.label': 'Inbox',
    'inbox.labelCount': 'Inbox, {count} chats need you',
    'inbox.labelCount.one': 'Inbox, 1 chat needs you',
    'inbox.needsYou': 'Needs you',
    'inbox.empty': 'No chat needs you',
    'inbox.loading': 'Loading…',
    'inbox.failed': 'The chats did not load',
    'inbox.again': 'Try again',

    'warnings.label': 'Warnings ({count})',
    'warnings.title': 'Warnings',
    'warnings.openLogs': 'Open logs folder',

    'warning.settingsNotSaved': 'Settings last until you close Monolith: the database is not enabled.',
    'warning.storageFailed': 'The database could not be opened; settings last until you close Monolith.',
    'warning.foldersNotProtected': 'Some data folders could not be locked to your Windows account.',
    'warning.loggingDegraded': 'The log file could not be opened.',
    'warning.saveFailed': 'A setting could not be saved: {message}',
    'warning.backendUnavailable': 'The app core did not answer; showing defaults.',
    'warning.runtime.bridgeUnavailable': 'The local bridge did not start, so chats cannot start.',
    'warning.runtime.relayMissing':
      'monolith-relay.exe is missing next to Monolith; chats cannot report that they started.',
    'warning.runtime.bundledConptyMissing':
      'The bundled console host is missing; chats use the one built into Windows, with fewer status reports.',
    'warning.runtime.providerVariablesIgnored':
      'Provider variables in your environment are not passed to chats: {detail}',
    'warning.runtime.parentSessionMarkers':
      'Monolith was started from inside a Claude Code session; its markers are removed for chats.',
    'warning.runtime.devCliOverride': 'Debug override: chats run {detail} instead of the installed CLI.',
    'warning.runtime.devCliOverrideRefused':
      'The debug override {detail} is not the workspace-built fake-claude, so it is not used.',
    'warning.runtime.devFakeKnobs': 'Debug override, fake-claude knobs: {detail}',
    'warning.runtime.devElicitationHookOff':
      'Debug override: chats load no Elicitation hook; MCP requests for input come on the chat itself.',
    'warning.runtime.databaseUnavailable': 'The database is not available, so chats cannot be stored.',
    'warning.runtime.other': 'Runtime warning {code}: {detail}',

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
    'cmd.about': 'About Monolith',
    'cmd.addAccount': 'Add account…',
    'cmd.filterAccount': 'Chats of {name}',
    'cmd.filterNeedsYou': 'Chats that need you',
    'cmd.filterArchived': 'Archived chats',
    'cmd.filterBackground': 'Background chats',
    'cmd.newChatIn': 'New chat in {name}',

    'link.title': 'Open this link?',
    'link.body': 'Check the address. It opens in your default browser.',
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

    'common.dismiss': 'Dismiss',
    'common.cancel': 'Cancel',
    'common.save': 'Save',
    'common.close': 'Close',
  },
);
