// English UI strings for Bypass permissions in a chat, in any folder (W3-03, W3-03b, ADR
// 0011; brief 3.7): the mode menu's row, its opt-in dialog, the badges and the plan-mode hint
// while the chat is opted in.

import { area } from './area';

// The key prefixes this area owns.
export const bypass = area(['bypass.'], {
  'bypass.badge': 'Bypass',
  'bypass.badge.label': 'Bypass permissions is on in this chat',
  'bypass.badge.chat': 'Bypass permissions: {title}',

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

  'bypass.dialog.title': 'Bypass permissions for this chat?',
  'bypass.dialog.lead':
    'Claude Code stops asking before it acts in this chat. Read what that means before you turn it on.',
  'bypass.dialog.anything':
    'Claude can change or delete anything in this folder and run any command, without asking.',
  'bypass.dialog.noPrompts':
    'No prompts for edits, commands or network access, including in .git, .claude, Dardanus’s runtime plugin and the --settings file of this chat.',
  'bypass.dialog.notSandbox':
    'This folder is not the container or virtual machine the Claude Code documentation asks for, and neither is a worktree.',
  'bypass.dialog.noBashSandbox': 'Native Windows has no Bash sandbox: commands run with your own rights.',
  'bypass.dialog.plan': 'Plan mode stops blocking edits.',
  'bypass.dialog.remain':
    'Deny rules, ask rules and the actions Claude Code always asks about still ask, and Dardanus’s browser site approvals still apply.',
  'bypass.dialog.scope': 'This chat only, until you turn it off. It is never a default for other chats.',
  'bypass.dialog.worktree':
    'Safer: a worktree chat works on a copy of the project. Start one with the Worktree chip in a new chat.',
  'bypass.dialog.restart':
    'Turning it on restarts the chat at your next message. Approvals you gave in this chat will be asked again.',
  'bypass.dialog.confirm': 'Turn on bypass',
  'bypass.dialog.error': 'Not turned on: {message}',
});
