// English UI strings for what a chat does (docs/design/redesign/chat.md 2.3, 2.14, 2.15): the chat
// menu, why an item is off, the bar of an archived chat, the question before Archive stops work, the
// notices of Archive, Export and Delete, the Delete and Compact dialogs, the goal chip.

import { area } from './area';

// The key prefixes this area owns.
export const lifecycle = area(['lifecycle.', 'goal.'], {
  'lifecycle.rename': 'Rename',
  'lifecycle.branch': 'Branch',
  'lifecycle.export': 'Export',
  'lifecycle.archive': 'Archive',
  'lifecycle.unarchive': 'Unarchive',
  'lifecycle.delete': 'Delete…',
  'lifecycle.why.offline': 'Monolith’s core does not answer',
  'lifecycle.why.notStarted': 'Send a message first',
  'lifecycle.why.working': 'Wait until the turn ends',
  'lifecycle.why.empty': 'Nothing to export yet',

  // The bar of an archived chat, in place of the composer.
  'lifecycle.bar.archived': 'Archived',

  // Before Archive stops work.
  'lifecycle.stopArchive.title': 'Stop and archive?',
  'lifecycle.stopArchive.confirm': 'Stop and archive',
  'lifecycle.work.turn': 'The turn that runs',
  'lifecycle.work.agent': 'An agent',
  'lifecycle.work.command': 'A command',
  'lifecycle.work.watcher': 'A watcher',
  'lifecycle.work.watchers': '{count} watchers',
  'lifecycle.work.schedule': 'A scheduled run',
  'lifecycle.work.scheduleAt': 'A scheduled run at {time}',
  'lifecycle.work.other': 'Background work',

  // Notices.
  'lifecycle.archived': 'Archived “{title}”',
  'lifecycle.exported': 'Exported',
  'lifecycle.showInExplorer': 'Show in Explorer',
  'lifecycle.deleted': 'Deleted “{title}”',
  'lifecycle.failed': 'That did not work: {message}',

  // Delete.
  'lifecycle.delete.title': 'Delete this chat?',
  'lifecycle.delete.text': '{agent} keeps its own copy of the conversation until its cleanup removes it.',
  'lifecycle.delete.confirm': 'Delete',

  // Compact (Context, Usage).
  'lifecycle.cancel': 'Cancel',
  'lifecycle.compact.title': 'Compact the conversation',
  'lifecycle.compact.body':
    'Claude Code summarizes the conversation so far, so it fills less of the context. You can say what the summary should keep.',
  'lifecycle.compact.focus': 'What to keep (optional)',
  'lifecycle.compact.placeholder': 'For example: the API decisions and the open questions',
  'lifecycle.compact.sends': 'Sends {text} as your message.',
  'lifecycle.compact.confirm': 'Compact',

  'goal.chip': 'Goal: {goal}',
  'goal.hint': 'Claude Code keeps working until this holds. Clear sends /goal clear.',
  'goal.clear': 'Clear the goal',
});
