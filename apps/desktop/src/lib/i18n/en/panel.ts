// English UI strings for the chat's side panel: its tabs.

import { area } from './area';

// The key prefixes this area owns.
export const panel = area(['panel.'], {
  'panel.label': 'Side panel',
  'panel.usage': 'Usage',
  'panel.folders': 'Folders',
  'panel.extensions': 'Extensions',
  'panel.plan.copy': 'Copy',
  'panel.folders.empty': 'Folders you add to this chat from a request show here.',
  'panel.folders.intro':
    'Claude Code can read and edit these folders besides the project folder. Each start of this chat passes them again.',
  'panel.folders.remove': 'Remove {folder}',
  'panel.folders.error': 'The folder was not removed. Try again.',
  'panel.usage.empty': 'Tokens, context and plan limits of this chat show here after the first turn.',
});
