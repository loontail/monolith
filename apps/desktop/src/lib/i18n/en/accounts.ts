// English UI strings for AI accounts: their page in Settings, linking and signing in, limits, the
// chips and the menu (docs/design/redesign/accounts-settings.md 2.5-2.14), and "Continue in a
// terminal" until CH-4 has it.

import { area } from './area';

// The key prefixes this area owns.
export const accounts = area(['account.', 'link.account.', 'limit.'], {
  'account.account': 'Account',
  'account.chip': 'Account: {account}',
  'account.chipState': 'Account: {account}, {state}',
  'account.removed': 'Removed',
  'account.signedOut': 'Signed out',
  'account.signingIn': 'Signing in',
  'account.programMissing': '{program} is not installed',
  'account.programOld': '{program} is too old',
  'account.wasRemoved': '{account} was removed',
  'account.link': 'Link an AI account',
  'account.modelDropped':
    'The model you picked is not offered for {account}, so this chat starts on the account’s default model.',

  // Settings, AI accounts.
  'account.add': 'Link account',
  'account.none': 'No AI account yet',
  'account.rename': 'Rename',
  'account.signOut': 'Sign out',
  'account.remove': 'Remove',
  'account.card.signIn': 'Sign-in',
  'account.card.limits': 'Limits',
  'account.card.program': 'Program',
  'account.card.rules': 'Organization rules',

  'account.signIn.until': 'Signed in until {date}',
  'account.signIn.in': 'Signed in',
  'account.signIn.out': 'Signed out',
  'account.signIn.apiKey': 'Signed in with an API key, not a subscription',
  'account.signIn.unusable': 'This sign-in cannot be used',
  'account.signIn.other': 'This is another account now',
  'account.signIn.same': 'Same sign-in as {accounts}',
  'account.signIn.terminal': 'Shared with your terminal',
  'account.signIn.action': 'Sign in',
  'account.signIn.again': 'Sign in again',
  'account.signIn.useIt': 'Use it',

  'account.label.empty': 'Enter a name',
  'account.label.tooLong': 'Use at most {max} characters',
  'account.label.unprintable': 'Some of these characters cannot be used',
  'account.label.taken': 'Another account has this name',
  'account.label.takenHere': 'There is already an account with this name',

  'account.signOut.title': 'Sign out of {account}?',
  'account.signOut.text': 'Its MCP sign-ins go too. Skills, settings and chats stay.',
  'account.remove.title': 'Remove {account}?',
  'account.remove.text':
    'It is signed out and its folder is deleted: skills, settings, memory. Its chats stay readable.',
  'account.remove.terminal': 'The sign-in of your terminal stays.',
  'account.stops.one': '1 chat is running and will stop.',
  'account.stops.many': '{count} chats are running and will stop.',
  'account.again.title': 'Sign in again to {account}?',
  'account.again.one': '1 chat of {account} runs. It stops while you sign in.',
  'account.again.many': '{count} chats of {account} run. They stop while you sign in.',
  'account.again.terminal': 'This replaces the sign-in your terminal uses.',
  'account.again.stop': 'Stop and sign in',
  'account.useIt.title': 'Use the other account?',
  'account.useIt.text':
    '{account} is signed in as another account now. Its earlier chats stay readable and cannot continue here.',

  // Linking and signing in (2.6).
  'link.account.title': 'Link an AI account',
  'link.account.agent': 'Agent',
  'link.account.name': 'Name',
  'link.account.signIn': 'Sign in',
  'link.account.starting': 'Starting the sign-in',
  'link.account.browser': 'Finish signing in in your browser',
  'link.account.slow': 'The browser did not open?',
  'link.account.openAgain': 'Open again',
  'link.account.useConsole': 'Use a console',
  'link.account.console': 'Finish the sign-in here',
  'link.account.checking': 'Checking the sign-in',
  'link.account.notFinished': 'The sign-in did not finish',
  'link.account.wrongKind': 'That is an API key sign-in. Monolith needs a subscription.',
  'link.account.refused': 'Your organization does not allow this sign-in',
  'link.account.failed': 'The sign-in could not be checked',
  'link.account.later': '{account} was not linked. Its sign-in is removed at the next start: {reason}',
  'link.account.looking': 'Looking for {program}',
  'link.account.tooOld': '{program} {version} is too old, {required} or later is needed',
  'link.account.install': 'How to install',
  'link.account.update': 'How to update',

  // Limits (2.5, 2.10): the account's own, and nothing about any other.
  'limit.until': 'Limit until {time}',
  'limit.reached': 'Limit reached',
  'limit.left': '{percent}% left',
  'limit.window.fiveHours': '5 hours',
  'limit.window.week': 'Week',
  'limit.window.weekOf': 'Week, {name}',
  'limit.window.weekApps': 'Week, other apps',
  'limit.window.extra': 'Extra usage',
  'limit.resetsAt': 'Resets at {time}',
  'limit.resetsOn': 'Resets on {day}',
  'limit.resetAt': 'Reset at {time}',
  'limit.resetOn': 'Reset on {day}',
  'limit.seenAt': 'Last seen at {time}',
  'limit.seenOn': 'Last seen on {day}',
  'limit.none': 'Not reported yet',
  'limit.notReported': 'Not reported by {program}',
  'limit.check': 'Check',
  'limit.failed': 'Limits could not be read: {reason}',

  'account.terminal.item': 'Continue in a terminal…',
  'account.terminal.itemHint': 'Copy the command that resumes this chat in Claude Code',
  'account.terminal.title': 'Continue in a terminal',
  'account.terminal.body':
    'Run this command in your own terminal to continue “{title}” with Claude Code under {account}.',
  'account.terminal.bodyDefault':
    'Run this command in your own terminal to continue “{title}” with Claude Code. {account} is your existing Claude Code sign-in, so no folder needs to be set.',
  'account.terminal.shells': 'Shell',
  'account.terminal.shell.powershell': 'PowerShell',
  'account.terminal.shell.cmd': 'Command Prompt',
  'account.terminal.shell.posix': 'Git Bash',
  'account.terminal.command': 'Command',
  'account.terminal.copy': 'Copy command',
  'account.terminal.copied': 'Copied',
  'account.terminal.copyFailed': 'The command could not be copied. Select it and copy it yourself.',
  'account.terminal.notInResume':
    'Chats Monolith runs do not appear in Claude Code’s /resume list; this command opens this one by its id.',
  'account.terminal.sticky': 'In PowerShell and Command Prompt the folder stays set for that window.',
  'account.terminal.separate':
    'What you do in the terminal does not show up in this window; Claude Code knows it when the chat continues here.',
  'account.terminal.lockHeld':
    'This chat is still running in Monolith. Stop it here first: two Claude Code processes on one conversation lose messages.',
  'account.terminal.stop': 'Stop this chat',
  'account.terminal.none': 'This chat has no Claude Code conversation yet. Send it a message first.',
  'account.terminal.removed':
    'This chat’s account was removed with its folder, so the chat cannot be resumed.',
  'account.terminal.loading': 'Reading the chat…',
  'account.terminal.error': 'The command could not be read: {message}',
});
