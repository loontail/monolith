// Background work (W2-10, docs/design/activity.md): the Esc and Stop confirm, the
// minimal Stop on a background agent's block, the notes about held and evicted chats, and
// the "finishing background work" refusal's action. W3-01a adds the Activity view here.

import { area } from './area';

export const activity = area(['activity.'], {
  'activity.stop': 'Stop',
  'activity.stop.hint': 'Stop this background agent',
  'activity.stop.failed': 'Could not stop it: {message}',

  'activity.confirm.title.one': 'Stop also ends 1 background task',
  'activity.confirm.title': 'Stop also ends {count} background tasks',
  'activity.confirm.title.agents.one': 'Stop also ends 1 background agent',
  'activity.confirm.title.agents': 'Stop also ends {count} background agents',
  'activity.confirm.title.end': 'End Claude Code in this chat now?',
  'activity.confirm.body.interrupt':
    'Claude is working in the background. Stopping the turn now ends this work too:',
  'activity.confirm.body.stop': 'Stopping Claude Code ends everything it runs for this chat:',
  'activity.confirm.body.end':
    'Claude Code is finishing this work. Ending it now stops everything it still runs:',
  'activity.confirm.approvals': 'Approvals you gave in this chat will be asked again.',
  'activity.confirm.stopAll': 'Stop all',
  'activity.confirm.cancel': 'Cancel',
  'activity.confirm.label': 'Confirm Stop',

  'activity.kind.agent': 'Agent',
  'activity.kind.shell': 'Command',
  'activity.kind.workflow': 'Workflow',
  'activity.kind.monitor': 'Watcher',
  'activity.kind.mcp': 'MCP task',
  'activity.kind.remote': 'Cloud session',
  'activity.kind.other': 'Task',
  'activity.kind.wakeup': 'Wakeup',
  'activity.kind.cron': 'Scheduled job',
  'activity.untitled': 'Untitled',

  'activity.held.schedule': 'A loop is scheduled: this chat stays open past its idle time.',
  'activity.held.watcher': 'A watcher is running: this chat stays open past its idle time.',
  'activity.held.background': 'Background work is running: this chat stays open past its idle time.',
  'activity.held.cliBusy': 'Claude Code still reports work: this chat stays open past its idle time.',
  'activity.evicted':
    'Closed to make room for “{chat}”. Approvals you gave in this chat will be asked again.',
  'activity.evicted.untitled':
    'Closed to make room for a new chat. Approvals you gave in this chat will be asked again.',
});
