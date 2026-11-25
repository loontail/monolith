// English names of the shells (W3-15), for Settings. The panel's strings are in ./shell.ts, the rows
// of Settings › Editor and terminal in ./settings.ts.

import { area } from './area';

// The key prefixes this area owns.
export const terminal = area(['terminal.'], {
  'terminal.shell.pwsh': 'PowerShell',
  'terminal.shell.windowsPowerShell': 'Windows PowerShell',
  'terminal.shell.cmd': 'Command Prompt',
  'terminal.shell.gitBash': 'Git Bash',
  'terminal.shell.wsl': 'WSL',
});
