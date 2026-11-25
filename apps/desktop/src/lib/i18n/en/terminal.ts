// English UI strings of the shells' names (W3-15). The panel's are in ./shell.ts, the Settings row's in
// ./settings.ts.

import { area } from './area';

// The key prefixes this area owns.
export const terminal = area(['terminal.'], {
  'terminal.shell.pwsh': 'PowerShell',
  'terminal.shell.windowsPowerShell': 'Windows PowerShell',
  'terminal.shell.cmd': 'Command Prompt',
  'terminal.shell.gitBash': 'Git Bash',
  'terminal.shell.wsl': 'WSL',
});
