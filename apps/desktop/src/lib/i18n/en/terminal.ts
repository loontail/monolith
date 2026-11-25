// English UI strings of Settings › Terminal (W3-15). The panel's are in ./shell.ts.

import { area } from './area';

// The key prefixes this area owns.
export const terminal = area(['terminal.', 'settings.terminal.'], {
  'terminal.shell.pwsh': 'PowerShell',
  'terminal.shell.windowsPowerShell': 'Windows PowerShell',
  'terminal.shell.cmd': 'Command Prompt',
  'terminal.shell.gitBash': 'Git Bash',
  'terminal.shell.wsl': 'WSL',

  'settings.terminal.body': 'Your own shells in the panel below the chat. Ctrl+` shows and hides it.',
  'settings.terminal.shell': 'Default shell',
  'settings.terminal.shellHint': 'New terminals start this shell in the open chat’s folder.',
  'settings.terminal.auto': 'Automatic',
  'settings.terminal.autoHint': 'PowerShell 7, else Windows PowerShell, else Command Prompt',
  'settings.terminal.missing': 'Not installed',
  'settings.terminal.rules': 'How terminals work',
  'settings.terminal.environment':
    'Terminals get your usual environment, the one a program started from the Start menu gets, plus TERM_PROGRAM=Monolith. Nothing from Monolith or your accounts is added.',
  'settings.terminal.claude':
    'A Claude Code you run in a terminal uses your own default sign-in. It is not a Monolith chat, and Monolith never types into a terminal.',
  'settings.terminal.exit': 'Closing Monolith ends every terminal and everything running in it.',
  'settings.terminal.output': 'Terminal output stays in memory and is never saved.',
});
