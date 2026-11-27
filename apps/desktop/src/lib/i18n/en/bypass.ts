// English UI strings for Bypass permissions in a chat, in any folder (ADR 0011;
// docs/design/redesign/chat.md 2.16): why the mode menu's Bypass row is off, its opt-in dialog and
// the plan-mode hint while the chat is opted in.

import { area } from './area';

// The key prefixes this area owns.
export const bypass = area(['bypass.'], {
  'bypass.off.worktreeRemoved': 'The worktree was removed',
  'bypass.off.policy': 'Set by your organization',
  'bypass.off.newChat': 'Turn it on in the chat, once it has started',

  'bypass.planHint': 'Plans first. With Bypass permissions on for this chat, plan mode does not block edits.',

  'bypass.dialog.title': 'Bypass permissions?',
  'bypass.dialog.runs': 'Commands run and files change without asking.',
  'bypass.dialog.asks': 'Ask rules you set still ask.',
  'bypass.dialog.scope': 'This chat only.',
  'bypass.dialog.restart': 'The chat restarts with your next message.',
  'bypass.dialog.confirm': 'Turn on',
  'bypass.dialog.error': 'Not turned on: {message}',
});
