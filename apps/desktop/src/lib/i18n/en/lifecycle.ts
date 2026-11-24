// English UI strings for the chat lifecycle (W3-08; docs/design/chat-structured.md 15):
// the chat menu's actions, the sidebar row's hover actions and its Archived section, the
// Delete and Compact dialogs, the goal chip and the queued bubble's Take back and Send now.

import { area } from './area';

// The key prefixes this area owns.
export const lifecycle = area(['lifecycle.', 'goal.', 'queue.'], {
  'lifecycle.archive': 'Archive',
  'lifecycle.archiveHint': 'Moves it to Archived in the sidebar.',
  'lifecycle.unarchive': 'Unarchive',
  'lifecycle.unarchiveHint': 'Back under its project.',
  'lifecycle.delete': 'Delete…',
  'lifecycle.deleteHint': 'Removes it from Dardanus.',
  'lifecycle.export': 'Export as Markdown…',
  'lifecycle.exportHint': 'Saves the conversation to a file you choose.',
  'lifecycle.copyId': 'Copy session id',
  'lifecycle.copyIdHint': 'Claude Code’s id, for claude --resume.',
  'lifecycle.openFolder': 'Open folder',
  'lifecycle.openFolderHint': 'The chat’s folder in Explorer.',
  'lifecycle.compact': 'Compact now…',
  'lifecycle.compactHint': 'Summarizes the conversation to free context.',
  'lifecycle.recap': 'Recap',
  'lifecycle.recapHint': 'A one-line summary of this session.',
  'lifecycle.afterTurn': 'After the current turn ends.',
  'lifecycle.archived': 'Archived',
  'lifecycle.archivedHint': 'This chat is archived',
  'lifecycle.row.actions': 'Actions for {title}',
  'lifecycle.row.archive': 'Archive {title}',
  'lifecycle.row.unarchive': 'Unarchive {title}',
  'lifecycle.section.show': 'Show archived chats',
  'lifecycle.section.hide': 'Hide archived chats',
  'lifecycle.cancel': 'Cancel',
  'lifecycle.delete.title': 'Delete “{title}”?',
  'lifecycle.delete.untitled': 'this chat',
  'lifecycle.delete.body': 'The chat, its history and its attachments leave Dardanus. This cannot be undone.',
  'lifecycle.delete.transcript':
    'Claude Code keeps its own transcript of the conversation until its cleanup removes it (cleanupPeriodDays, 30 days by default).',
  'lifecycle.delete.running': 'The chat is running: Delete stops it first.',
  'lifecycle.delete.confirm': 'Delete',
  'lifecycle.delete.busy': 'Deleting…',
  'lifecycle.compact.title': 'Compact the conversation',
  'lifecycle.compact.body':
    'Claude Code summarizes the conversation so far, so it fills less of the context. You can say what the summary should keep.',
  'lifecycle.compact.focus': 'What to keep (optional)',
  'lifecycle.compact.placeholder': 'For example: the API decisions and the open questions',
  'lifecycle.compact.sends': 'Sends {text} as your message.',
  'lifecycle.compact.confirm': 'Compact',
  'lifecycle.deleted': 'Deleted “{title}”.',
  'lifecycle.exported': 'Exported to {path}',
  'lifecycle.copied': 'Session id copied.',
  'lifecycle.copyFailed': 'The session id could not be copied.',
  'lifecycle.failed': 'That did not work: {message}',
  'goal.chip': 'Goal: {goal}',
  'goal.hint': 'Claude Code keeps working until this holds. Clear sends /goal clear.',
  'goal.clear': 'Clear the goal',
  'queue.takeBack': 'Take back',
  'queue.takeBackHint': 'Withdraws it before Claude Code reads it; its text returns to the box.',
  'queue.sendNow': 'Send now',
  'queue.sendNowHint':
    'Claude Code reads it now: work that can move goes to the background, otherwise the turn stops.',
});
