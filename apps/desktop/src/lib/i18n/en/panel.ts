// English UI strings for the chat's side panel: its tabs and Changes.

import { area } from './area';

// The key prefixes this area owns.
export const panel = area(['panel.', 'changes.'], {
  'panel.label': 'Side panel',
  'panel.changes': 'Changes',
  'panel.usage': 'Usage',
  'panel.folders': 'Folders',
  'panel.extensions': 'Extensions',
  'panel.plan.copy': 'Copy',
  'panel.folders.empty': 'Folders you add to this chat from a request show here.',
  'panel.folders.intro':
    'Claude Code can read and edit these folders besides the project folder. Each start of this chat passes them again.',
  'panel.folders.remove': 'Remove {folder}',
  'panel.folders.error': 'The folder was not removed. Try again.',
  'panel.changes.empty': 'Files Claude Code edits in this chat show here, with their diffs.',
  'panel.usage.empty': 'Tokens, context and plan limits of this chat show here after the first turn.',

  'changes.files': '{count} files changed in this chat',
  'changes.files.one': '1 file changed in this chat',
});
