// Background work (docs/design/activity.md): the notes about chats held open and closed to make
// room, and what a task without a title is called in the chat's Stop question. The Agents panel's
// words are its own (agents.ts).

import { area } from './area';

export const activity = area(['activity.'], {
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
