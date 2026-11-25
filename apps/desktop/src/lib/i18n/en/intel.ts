// English UI strings for code intelligence in the editor (W4-10): the first-start card (L16),
// the server's status, the edit preview, code actions, the Output dialog, the Problems panel
// and Settings › Language servers' per-language panel.

import { area } from './area';

export const intel = area(['intel.', 'problems.'], {
  'intel.confirm.title': 'Start {name} for this folder?',
  'intel.confirm.body':
    'It reads the files in {folder} and may run programs from it (build scripts, macros). Start it only for folders you trust.',
  'intel.confirm.local':
    'This program is inside the folder itself, so it is part of the repository. Start it only if you trust the repository.',
  'intel.confirm.program': 'Runs',
  'intel.confirm.source.managed': 'Downloaded and verified by Monolith, version {version}',
  'intel.confirm.source.installed': 'Installed on this computer',
  'intel.confirm.source.custom': 'A custom server you set up',
  'intel.confirm.start': 'Start',
  'intel.confirm.notNow': 'Not now',
  'intel.declined': '{name} is not running for this folder.',
  'intel.declined.start': 'Start…',
  'intel.untrusted':
    'Language servers run only in folders you trust. Start a chat in this project to review the folder first.',
  'intel.crashed': '{name} stopped: {reason}',
  'intel.failed': '{name} could not start: {reason}',
  'intel.restart': 'Restart',
  'intel.output': 'Output',
  'intel.menu.label': 'Language server',
  'intel.preview.title': '{label}',
  'intel.preview.summary': '{edits} changes in {files} files',
  'intel.preview.summaryOne': '{edits} changes in 1 file',
  'intel.preview.open': 'open',
  'intel.preview.more': '{count} more lines change',
  'intel.preview.apply': 'Apply',
  'intel.preview.cancel': 'Cancel',
  'intel.preview.note':
    'Open files change in the editor (undo works). Other files are written now, and only if they are unchanged since this preview.',
  'intel.actions.label': 'Code actions',
  'intel.actions.preferred': 'Preferred',
  'intel.output.title': '{name}: output',
  'intel.output.empty': 'The server wrote nothing to its error output.',
  'intel.output.note': 'Kept in memory only, never written to Monolith’s logs.',
  'intel.output.close': 'Close',
  'intel.settings.title': 'Code intelligence by language',
  'intel.settings.body':
    'Which server runs for each language, and what the editor does with it. Servers start only in trusted folders, after you confirm them once per folder.',
  'intel.settings.enabled': 'On',
  'intel.settings.formatOnSave': 'Format on save',
  'intel.settings.server': 'Server',
  'intel.settings.automatic': 'Automatic (the first downloaded server)',
  'intel.settings.managed': '{name} (downloaded)',
  'intel.settings.managedMissing': '{name} (not downloaded)',
  'intel.settings.installed': '{name}: {path}',
  'intel.settings.custom': 'Custom program…',
  'intel.settings.customProgram': 'Program (.exe)',
  'intel.settings.customArgs': 'Arguments',
  'intel.settings.customSave': 'Use this program',
  'intel.settings.none': 'No language server is configured yet.',
  'problems.error': 'Error',
  'problems.warning': 'Warning',
  'problems.info': 'Information',
  'problems.hint': 'Hint',
  'problems.outside': 'This file is outside the project’s folders.',
});
