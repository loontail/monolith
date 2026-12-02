// English UI strings for Bypass permissions in a chat, in any folder: why the mode menu's Bypass row is
// off, its opt-in's question and the plan-mode hint while the chat is opted in.

import { area } from './area';

// The key prefixes this area owns.
export const bypass = area(['bypass.'], {
  'bypass.off.worktreeRemoved': 'The worktree was removed',
  'bypass.off.policy': 'Set by your organization',

  'bypass.planHint': 'Plans first; with Bypass on, edits go through',

  'bypass.dialog.title': 'Bypass permissions in this chat?',
  'bypass.dialog.line': 'Commands and edits go through without asking.',
  'bypass.dialog.confirm': 'Turn on',
  'bypass.dialog.error': 'Not turned on: {message}',
});
