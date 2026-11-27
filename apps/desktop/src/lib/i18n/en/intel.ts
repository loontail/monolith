// English UI strings for code intelligence in the editor (files-editor.md 2.15, 5.5): the Review of
// a server program inside the folder, the edit preview, code actions, the Output dialog, what the
// language servers' features say, and the problems' severities.

import { area } from './area';

export const intel = area(['intel.', 'lsp.', 'problems.'], {
  // Strip 14's Review: a program that lies in the folder itself.
  'intel.confirm.title': 'Start {name}?',
  'intel.confirm.local':
    'This program lies in the folder itself, so it is part of the repository. Start it only if you trust the repository.',
  'intel.confirm.program': 'Runs',
  'intel.confirm.folder': 'In',
  'intel.confirm.start': 'Start',

  'intel.preview.title': '{label}',
  'intel.preview.summary': '{edits} changes in {files} files',
  'intel.preview.summaryOne': '{edits} changes in 1 file',
  'intel.preview.summaryOneChange': '1 change in 1 file',
  'intel.preview.open': 'open',
  'intel.preview.more': '{count} more lines change',
  'intel.preview.moreOne': '1 more line changes',
  'intel.preview.apply': 'Apply',
  'intel.preview.note':
    'Open files change in the editor (undo works). Other files are written now, and only if they are unchanged since this preview.',
  'intel.actions.label': 'Code actions',
  'intel.actions.preferred': 'Preferred',
  'intel.output.title': '{name}: output',
  'intel.output.empty': 'The server wrote nothing to its error output.',
  'intel.output.messages': 'Messages',
  'intel.output.note': 'Kept in memory only, never written to Monolith’s logs.',

  // What the features say, after the user's own command.
  'lsp.msg.refused.empty': 'The language server proposed no changes.',
  'lsp.msg.refused.outsideRoots': 'The change touches a file outside this folder, so it was not applied.',
  'lsp.msg.refused.fileOperations':
    'The change creates, renames or deletes files, which Monolith does not apply from a language server.',
  'lsp.msg.refused.readOnly': 'The change touches a file that is read-only here, so it was not applied.',
  'lsp.msg.refused.unreadable': 'A file the change touches could not be read, so it was not applied.',
  'lsp.msg.refused.badEdits':
    'The language server sent overlapping or malformed edits, so nothing was applied.',
  'lsp.msg.refused.versionMismatch':
    'The file changed since the language server computed the change. Try again.',
  'lsp.msg.cancelled': 'The change was cancelled.',
  'lsp.msg.changedSince': 'A file changed since the preview, so nothing was applied. Try again.',
  'lsp.msg.notWritten': 'Not written: {files}',
  'lsp.msg.outside': 'That file is outside this folder, so it does not open here.',
  'lsp.msg.renameFailed': 'Rename failed: {reason}',
  'lsp.msg.nothingToRename': 'The language server found nothing to rename here.',
  'lsp.msg.renameTo': 'Rename to {name}',
  'lsp.msg.readOnly': 'This file is read-only here.',
  'lsp.msg.commandFailed': '{title}: {reason}',
  'lsp.msg.actionsFailed': 'Code actions failed: {reason}',
  'lsp.msg.noActions': 'No code actions here.',
  'lsp.msg.notRunning': 'The language server is not running.',
  'lsp.msg.startFailed': '{server} did not start: {reason}',
  'lsp.rename.label': 'Rename to',
  'lsp.rename.preview': 'Preview',
  // lsp-client's own words (EditorState.phrases): a failed F12, Ctrl+F12, Shift+Alt+F or signature
  // help says so in a line under the text, after the user's key; the server's reason follows.
  'lsp.client.definitionFailed': 'Go to definition failed',
  'lsp.client.formatFailed': 'Format failed',
  'lsp.client.signatureFailed': 'Signature help failed',
  'lsp.client.close': 'Close',

  'problems.error': 'Error',
  'problems.warning': 'Warning',
  'problems.info': 'Information',
  'problems.hint': 'Hint',
  'problems.outside': 'This file is outside the project’s folders.',
});
