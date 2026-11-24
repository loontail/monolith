// English UI strings for Branch chat (W3-12; docs/design/chat-structured.md 20): the chat
// menu's item, Branch from here on the latest message, the dialog, the lineage dividers above
// a branch's own messages, the sidebar glyph and the refusals. Nothing here offers or names
// another account (C5): a branch always runs under the chat's own account.

import { area } from './area';

// The key prefixes this area owns.
export const branch = area(['branch.'], {
  'branch.item': 'Branch chat',
  'branch.itemHint': 'A new chat goes on from here; this one stays as it is.',
  'branch.afterTurn': 'After the current turn ends.',
  'branch.here': 'Branch from here',
  'branch.dialog.title': 'Branch “{title}”',
  'branch.dialog.untitled': 'this chat',
  'branch.dialog.body':
    'A new chat starts with this chat’s history and goes on from there. This chat stays as it is.',
  'branch.dialog.here': 'It starts after your latest message and its answer.',
  'branch.dialog.account': 'It runs under {account}, this chat’s account.',
  'branch.dialog.terminal': 'This chat ran in a terminal: the new chat goes on with it as a chat.',
  'branch.dialog.approvals': 'Approvals you gave in this chat will be asked again in the new one.',
  'branch.dialog.message': 'First message (optional)',
  'branch.dialog.placeholder': 'Leave it empty to open the new chat and write later',
  'branch.dialog.sends': 'Sent in the new chat as soon as it starts.',
  'branch.dialog.confirm': 'Branch',
  'branch.dialog.confirmSend': 'Branch and send',
  'branch.dialog.busy': 'Branching…',
  'branch.cancel': 'Cancel',
  'branch.failed': 'The chat could not be branched: {message}',
  'branch.lineage.from': 'From “{title}”',
  'branch.lineage.fromTerminal': 'From “{title}”, a terminal chat',
  'branch.lineage.archived': 'archived',
  'branch.lineage.open': 'Open',
  'branch.lineage.openHint': 'Open “{title}”',
  'branch.lineage.gone': 'Earlier messages were in “{title}”, which was deleted.',
  'branch.lineage.branched': 'Branched · {time}',
  'branch.lineage.loading': 'Reading the earlier messages…',
  'branch.lineage.failed': 'The earlier messages could not be read: {message}',
  'branch.glyph': 'Branched from “{title}”',
  'branch.refusal.sourceBusy.title': 'The chat is busy',
  'branch.refusal.sourceBusy.body':
    'Branch it when its turn has ended and nothing waits for you, or stop it first.',
  'branch.refusal.noTranscript.title': 'No saved history to branch',
  'branch.refusal.noTranscript.body':
    'Claude Code has no saved history of this chat in this account’s folder: it never got a message, or its retention removed it.',
  'branch.refusal.forkFailed.title': 'Claude Code did not branch this chat',
  'branch.refusal.forkFailed.body':
    'Monolith stopped it so the original chat’s conversation does not go on here. This chat stays readable; branch the original again.',
  'branch.refusal.branchPoint.title': 'Branch from the latest message',
  'branch.refusal.branchPoint.body': 'Branching from an earlier message comes with conversation rewind.',
});
