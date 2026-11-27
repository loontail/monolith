// English UI strings for Branch (W3-12; docs/design/redesign/chat.md 2.3): its refusals. The chat
// menu's item is the lifecycle's. Nothing here offers or names another account (C5): a branch
// always runs under the chat's own account.

import { area } from './area';

// The key prefixes this area owns.
export const branch = area(['branch.'], {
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
