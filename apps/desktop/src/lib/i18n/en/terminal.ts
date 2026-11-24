// English UI strings for the terminal panel (W3-15) and its Settings section.

import { area } from './area';

// The key prefixes this area owns.
export const terminal = area(['terminal.', 'settings.terminal.'], {
  'terminal.panel': 'Terminal',
  'terminal.tabs': 'Terminals',
  'terminal.new': 'New terminal',
  'terminal.newShell': 'New {shell}',
  'terminal.shells': 'Choose a shell',
  'terminal.split': 'Split terminal',
  'terminal.find': 'Find',
  'terminal.clear': 'Clear terminal',
  'terminal.kill': 'Kill terminal',
  'terminal.hide': 'Hide panel',
  'terminal.closeTab': 'Close {name}',
  'terminal.rename': 'Rename terminal',
  'terminal.renameLabel': 'Terminal name',
  'terminal.restart': 'Restart',
  'terminal.view': '{name} terminal',
  'terminal.starting': 'Starting {shell}…',
  'terminal.exited': '{shell} exited with code {code}.',
  'terminal.exitedNoCode': '{shell} exited.',
  'terminal.failed': '{shell} did not start: {message}',
  'terminal.cwdFallback': 'The folder is gone, so this terminal started in your home folder.',
  'terminal.noShell': 'No shell was found for your account.',
  'terminal.problem': 'The terminal could not start: {message}',
  'terminal.tip':
    'This is your own shell with your usual environment. A Claude Code you start here uses your default sign-in and is not a Dardanus chat. Dardanus never types into a terminal, so there is no “Run selection”.',
  'terminal.tipDismiss': 'Got it',
  'terminal.findPlaceholder': 'Find in terminal',
  'terminal.findNext': 'Next match',
  'terminal.findPrevious': 'Previous match',
  'terminal.findClose': 'Close find',
  'terminal.findNone': 'No results',
  'terminal.resize': 'Resize the panel',
  'terminal.shell.pwsh': 'PowerShell',
  'terminal.shell.windowsPowerShell': 'Windows PowerShell',
  'terminal.shell.cmd': 'Command Prompt',
  'terminal.shell.gitBash': 'Git Bash',
  'terminal.shell.wsl': 'WSL',
  'terminal.shell.unknown': 'Shell',

  'settings.terminal.body': 'Your own shells in the panel below the chat. Ctrl+` shows and hides it.',
  'settings.terminal.shell': 'Default shell',
  'settings.terminal.shellHint': 'New terminals start this shell in the open chat’s folder.',
  'settings.terminal.auto': 'Automatic',
  'settings.terminal.autoHint': 'PowerShell 7, else Windows PowerShell, else Command Prompt',
  'settings.terminal.missing': 'Not installed',
  'settings.terminal.rules': 'How terminals work',
  'settings.terminal.environment':
    'Terminals get your usual environment, the one a program started from the Start menu gets, plus TERM_PROGRAM=Dardanus. Nothing from Dardanus or your accounts is added.',
  'settings.terminal.claude':
    'A Claude Code you run in a terminal uses your own default sign-in. It is not a Dardanus chat, and Dardanus never types into a terminal.',
  'settings.terminal.exit': 'Closing Dardanus ends every terminal and everything running in it.',
  'settings.terminal.output': 'Terminal output stays in memory and is never saved.',
});
