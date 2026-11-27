// English UI strings for Bypass permissions in a chat, in any folder (ADR 0011;
// docs/design/redesign/chat.md 2.16): the mode menu's row, its opt-in dialog and the plan-mode hint
// while the chat is opted in.

import { area } from './area';

// The key prefixes this area owns.
export const bypass = area(['bypass.'], {
  'bypass.row': 'Bypass permissions',
  'bypass.row.setup': 'Set up…',
  'bypass.row.setupHint': 'This chat only · asks you to confirm first',
  'bypass.row.on': 'No prompts for edits, commands or network access in this chat',
  'bypass.row.turnOff': 'Turn off Bypass for this chat',
  'bypass.row.turnOffHint': 'Back to Manual; a running chat restarts at your next message',
  'bypass.row.pending': 'Applies when the chat restarts at your next message',
  'bypass.off.worktreeRemoved': 'This worktree was removed',
  'bypass.off.policy': 'Turned off by policy',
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
