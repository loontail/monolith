// English UI strings for Bypass permissions in a chat, in any folder: why the mode menu's Bypass row is
// off, its opt-in dialog and the plan-mode hint while the chat is opted in.

import { area } from './area';

// The key prefixes this area owns.
export const bypass = area(['bypass.'], {
  'bypass.off.worktreeRemoved': 'The worktree was removed',
  'bypass.off.policy': 'Set by your organization',

  'bypass.planHint': 'Plans first; with Bypass on, edits go through',

  'bypass.dialog.title': 'Bypass permissions?',
  'bypass.dialog.runs': 'Commands run and files change without asking.',
  'bypass.dialog.asks': 'Ask rules you set still ask.',
  'bypass.dialog.scope': 'This chat only.',
  'bypass.dialog.restart': 'The chat restarts now to take it.',
  'bypass.dialog.restartNext': 'The chat restarts with your next message.',
  'bypass.dialog.later': 'Applies after this answer: the chat restarts with your next message.',
  'bypass.dialog.next': 'Applies from your next message.',
  'bypass.dialog.start': 'The chat starts in Bypass.',
  'bypass.dialog.confirm': 'Turn on',
  'bypass.dialog.error': 'Not turned on: {message}',
});
