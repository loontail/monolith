// English UI strings for a chat session's state pill and why a start or send was refused.

import { area } from './area';

// The key prefixes this area owns.
export const session = area(['session.', 'refusal.'], {
  'session.menu': 'Chat actions',
  'session.state.startingShort': 'Starting',
  'session.state.working': 'Working',
  'session.state.needsYou': 'Needs you',
  'session.state.idle': 'Idle',
  'session.state.error': 'Error',
  'session.state.stopped': 'Not running',

  'refusal.action.signIn': 'Sign in',
  'refusal.action.retry': 'Try again',
  'refusal.action.openCli': 'Open Command line settings',
  'refusal.runtimeMissing.title': 'Sessions are not available in this build',
  'refusal.runtimeMissing.body': 'The session runtime is not part of this build yet.',
  'refusal.cliMissing.title': 'Claude Code was not found',
  'refusal.cliMissing.body':
    'Dardanus runs the claude.exe you installed. Install Claude Code yourself, then try again.',
  'refusal.belowGate.title': 'Claude Code is too old',
  'refusal.belowGate.body':
    'Update it in your own terminal (for example with “claude update”), then try again. Dardanus never updates it.',
  'refusal.identity.title': 'The sign-in does not match this account',
  'refusal.identity.body': 'Dardanus checks the sign-in before every start and refused this one:',
  'refusal.bridge.title': 'The local bridge is not running',
  'refusal.bridge.body': 'Chats need Dardanus’s local bridge for approvals and status.',
  'refusal.notSignedIn.title': 'This account is not signed in',
  'refusal.notSignedIn.body': 'Sign in to start chats with it.',
  'refusal.removed.title': 'This account was removed',
  'refusal.removed.body': 'Its chats stay readable, but it cannot start new ones.',
  'refusal.busy.title': 'This chat or account is busy',
  'refusal.busy.body': 'It is already open, or the account runs as many chats as it may at once.',
  'refusal.other.title': 'The chat could not start',
  'refusal.other.body': 'Claude Code reported:',
  'refusal.terminalSession.title': 'This chat ran in a terminal',
  'refusal.terminalSession.body': 'Chats from the terminal stay readable but cannot continue here.',
  'refusal.apiKey.title': 'This chat would use an API key',
  'refusal.apiKey.body':
    'Chats run only on the account’s subscription sign-in; Claude Code reported another key source.',
});
