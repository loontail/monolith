// English UI strings for the chat's side panel: its tabs, Changes and Todos.

import { area } from './area';

// The key prefixes this area owns.
export const panel = area(['panel.', 'todos.'], {
  'panel.label': 'Side panel',
  'panel.usage': 'Usage',
  'panel.folders': 'Folders',
  'panel.extensions': 'Extensions',
  'panel.plan.empty': 'When Claude asks to approve a plan, the plan shows here.',
  'panel.plan.copy': 'Copy',
  'panel.plan.copied': 'Copied',
  'panel.plan.export': 'Export as Markdown',
  'panel.plan.exported': 'Saved',
  'panel.plan.exportFailed': 'The file was not saved.',
  'panel.plan.status.open': 'Waiting for your approval',
  'panel.plan.status.approved': 'Approved',
  'panel.plan.status.declined': 'You kept planning',
  'panel.plan.status.closed': 'Closed without an answer',
  'panel.plan.asOf': 'Asked {time}',
  'panel.folders.empty': 'Folders you add to this chat from a request show here.',
  'panel.folders.intro':
    'Claude Code can read and edit these folders besides the project folder. Each start of this chat passes them again.',
  'panel.folders.remove': 'Remove {folder}',
  'panel.folders.removeHint': 'A removed folder stays available until the chat starts again.',
  'panel.folders.error': 'The folder was not removed. Try again.',
  'panel.usage.empty': 'Tokens, context and plan limits of this chat show here after the first turn.',

  'todos.title': 'Todos',
  'todos.progress': '{done} of {total}',
  'todos.status.pending': 'to do',
  'todos.status.in_progress': 'in progress',
  'todos.status.completed': 'done',
});
