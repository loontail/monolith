// English UI strings for the chat's side panel: its tabs and Todos.

import { area } from './area';

// The key prefixes this area owns.
export const panel = area(['panel.', 'todos.'], {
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

  'todos.title': 'Todos',
  'todos.progress': '{done} of {total}',
  'todos.status.pending': 'to do',
  'todos.status.in_progress': 'in progress',
  'todos.status.completed': 'done',
});
