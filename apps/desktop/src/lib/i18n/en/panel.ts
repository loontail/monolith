// English UI strings for the chat's side panel: its tabs, Changes and Todos.

import { area } from './area';

// The key prefixes this area owns.
export const panel = area(['panel.', 'todos.', 'changes.'], {
  'panel.label': 'Side panel',
  'panel.changes': 'Changes',
  'panel.usage': 'Usage',
  'panel.todos': 'Todos',
  'panel.plan': 'Plan',
  'panel.folders': 'Folders',
  'panel.extensions': 'Extensions',
  'panel.permissions': 'Permissions',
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
  'panel.changes.empty': 'Files Claude Code edits in this chat show here, with their diffs.',
  'panel.todos.empty': 'When Claude Code plans its work as a todo list, the list shows here.',
  'panel.usage.empty': 'Tokens, context and plan limits of this chat show here after the first turn.',

  'todos.title': 'Todos',
  'todos.progress': '{done} of {total}',
  'todos.status.pending': 'to do',
  'todos.status.in_progress': 'in progress',
  'todos.status.completed': 'done',

  'changes.files': '{count} files changed in this chat',
  'changes.files.one': '1 file changed in this chat',
});
