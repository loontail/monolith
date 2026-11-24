// English UI strings for the Settings dialog and its Command line section.

import { area } from './area';

// The key prefixes this area owns.
export const settings = area(['settings.', 'cli.'], {
  'settings.title': 'Settings',
  'settings.close': 'Close settings',
  'settings.sections': 'Settings sections',
  'settings.general': 'General',
  'settings.chats': 'Chats',
  'settings.chats.body': 'How chats start.',
  'settings.chats.thinking': 'Show thinking summaries',
  'settings.chats.thinkingHint':
    'Claude Code sends a short summary of the model’s thinking, shown in the thinking rows.',
  'settings.chats.thinkingUnavailable': 'Not available in this Claude Code version',
  'settings.chats.applies': 'Changes apply from the next start of a chat.',
  'settings.accounts': 'Accounts',
  'settings.projects': 'Projects',
  'settings.terminal': 'Terminal',
  'settings.commandLine': 'Command line',
  'settings.about': 'About',
  'settings.theme': 'Theme',
  'settings.themeHint': 'Black is the default. System follows Windows.',
  'settings.theme.dark': 'Black',
  'settings.theme.light': 'Light',
  'settings.theme.system': 'System',
  'settings.saved': 'Changes apply right away.',
  'settings.notPersisted': 'Changes last until you close Dardanus.',
  'settings.accounts.body': 'Each account keeps its own CLI sign-in, settings and history.',
  'settings.accounts.empty': 'No accounts yet.',
  'settings.accounts.addNote': 'Signing in from Dardanus arrives with the session runtime.',
  'settings.accounts.default': 'Default',
  'settings.projects.body':
    'Folders Dardanus knows. Removing one forgets it here and never touches the folder.',
  'settings.projects.empty': 'No projects yet.',
  'settings.projects.add': 'Add project',
  'settings.projects.rulesNote': 'Rules that pick an account per folder arrive with sessions.',
  'settings.cli.body':
    'Dardanus runs the claude.exe you installed, by its absolute path. It never downloads, patches or updates it.',
  'settings.cli.status': 'Not checked yet',
  'settings.cli.statusNote':
    'Detection of the installed CLI, its version and gate arrives with the session runtime.',

  'cli.ready': 'Ready',
  'cli.belowGate': 'Below the required version',
  'cli.notFound': 'Not found',
  'cli.path': 'Path',
  'cli.version': 'Version',
  'cli.installed': 'Installed',
  'cli.required': 'Required',
  'cli.atLeast': '{version} or later',
  'cli.unknownVersion': 'unknown',
  'cli.howToUpdate':
    'Update Claude Code in your own terminal (for example with “claude update”), keep one install, then check again.',
  'cli.recheck': 'Check again',
  'cli.checking': 'Checking the installed CLI…',
  'cli.error': 'The check failed: {message}',
  'cli.candidates': 'Installs found',
  'cli.override':
    'A debug-build override is active: sessions start a test program instead of the installed CLI.',
});
