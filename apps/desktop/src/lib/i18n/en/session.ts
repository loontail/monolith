// English UI strings for a chat session: why a start or a send was refused
// (docs/design/redesign/chat.md 2.7), one sentence and at most one action each.

import { area } from './area';

// The key prefixes this area owns.
export const session = area(['session.', 'refusal.'], {
  'session.menu': 'Chat actions',

  'refusal.runtimeMissing': 'Chats are not available in this build',
  'refusal.cliMissing': '{program} is not installed',
  'refusal.belowGate': '{program} is too old',
  'refusal.identity': '{account} is signed in as someone else now',
  'refusal.chatIdentity': 'This chat started under another sign-in of {account}',
  'refusal.bridge': 'The local bridge is not running',
  'refusal.notSignedIn': '{account} is signed out',
  'refusal.removed': 'This account was removed',
  'refusal.busy': 'This chat is open elsewhere',
  'refusal.cap': '{account} runs as many chats as it may',
  'refusal.profileBusy': 'All chats of {account} are busy',
  'refusal.apiKey': '{account} would use an API key',
  'refusal.policy': 'Your organization blocks this version of {program}',
  'refusal.backgroundWork': '{agent} is still finishing background work',
  'refusal.worktreeRemoved': 'The worktree was removed',
  'refusal.other': 'The message was not sent: {message}',
  'refusal.action.signIn': 'Sign in',
  'refusal.action.retry': 'Try again',
  'refusal.action.install': 'How to install',
  'refusal.action.update': 'How to update',
  'refusal.action.stop': 'Stop it',
  'refusal.action.newChat': 'New chat',
  'refusal.action.stopIdle': 'Stop idle chats',
  'refusal.idle.label': 'Idle chats of {account}',
  'refusal.idle.none': 'No idle chats',
  'refusal.idle.untitled': 'Untitled chat',
  'refusal.idle.all': 'Stop all',
});
