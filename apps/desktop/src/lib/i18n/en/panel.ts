// English UI strings for the chat's side panel: its tabs, Changes and Todos.

import { area } from './area';

// The key prefixes this area owns.
export const panel = area(['panel.', 'todos.', 'changes.'], {
  'panel.label': 'Side panel',
  'panel.changes': 'Changes',
  'panel.usage': 'Usage',
  'panel.todos': 'Todos',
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
