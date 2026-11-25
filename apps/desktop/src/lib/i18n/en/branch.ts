// English UI strings for Branch chat (W3-12; docs/design/redesign/chat.md 2.3, H12): the chat menu's
// item and what a refused branch says. Nothing here offers or names another account (C5): a branch
// always runs under the chat's own account.

import { area } from './area';

// The key prefixes this area owns.
export const branch = area(['branch.'], {
  'branch.item': 'Branch chat',
  'branch.itemHint': 'A new chat goes on from here; this one stays as it is.',
  'branch.afterTurn': 'After the current turn ends.',
  'branch.failed': 'The chat could not be branched: {message}',
});
