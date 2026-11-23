// English UI strings for accounts: the account menu, Add account and the browser sign-in.

import { area } from './area';

// The key prefixes this area owns.
export const accounts = area(['account.', 'addAccount.', 'signIn.'], {
  'account.add': 'Add account',
  'account.addMenu': 'Add account…',
  'account.menu': 'Account menu',
  'account.signedIn': 'Signed in',
  'account.notSignedIn': 'Not signed in',
  'account.defaultHint': 'New chats use this account',
  'account.accounts': 'Accounts',
  'account.settings': 'Settings',
  'account.about': 'About Dardanus',
  'account.signIn': 'Sign in',
  'account.signInAgain': 'Sign in again',
  'account.edit': 'Rename and colour…',
  'account.editTitle': 'Rename account',
  'account.signOut': 'Sign out…',
  'account.signOutDefault': 'Shared with your terminal and editor; sign out there.',
  'account.signOutTitle': 'Sign out of {label}?',
  'account.signOutBody':
    'Claude Code signs this account out in its own folder. It also removes the account’s MCP sign-ins and plugin secrets. Chats stay.',
  'account.signOutConfirm': 'Sign out',
  'account.remove': 'Remove…',
  'account.removeTitle': 'Remove {label}?',
  'account.removeBody':
    'Dardanus signs the account out first, then deletes its folder. Its chats stay readable; it cannot start new ones.',
  'account.removeDefaultBody':
    'Dardanus forgets this sign-in. Your Claude Code sign-in and its folder stay exactly as they are.',
  'account.removeConfirm': 'Remove',
  'account.actions': 'Actions for {label}',
  'account.busyRunning': '{count} chats are running',
  'account.defaultLogin': 'existing Claude Code sign-in',
  'account.expires': 'expires {date}',
  'account.sameAs': 'Same account as {labels}',
  'account.state.signedIn': 'Signed in',
  'account.state.needsSignIn': 'Needs sign-in',
  'account.state.expired': 'Signed out or expired',
  'account.state.mismatch': 'Sign-in can’t be used',
  'account.state.removed': 'Removed',
  'account.method.subscription': 'Subscription (claude.ai)',
  'account.method.console': 'Console (API key)',
  'account.error.update': 'The account could not be changed: {message}',
  'account.error.logout': 'The account could not be signed out: {message}',
  'account.error.remove': 'The account could not be removed: {message}',

  'addAccount.title': 'Add account',
  'addAccount.body': 'Each account keeps its own sign-in, settings and chat history.',
  'addAccount.adopt.title': 'Use your existing Claude Code sign-in',
  'addAccount.adopt.body': 'Chats then share their history with Claude Code in your terminal and in VS Code.',
  'addAccount.adopt.desktop': 'Chats made in the official desktop app stay in that app.',
  'addAccount.adopt.action': 'Use it',
  'addAccount.detecting': 'Looking for an existing Claude Code sign-in…',
  'addAccount.label': 'Name',
  'addAccount.labelTooLong': 'Use at most {max} characters.',
  'addAccount.color': 'Colour',
  'addAccount.colorN': 'Colour {n}',
  'addAccount.continue': 'Continue',
  'addAccount.error': 'That did not work: {message}',
  'addAccount.signIn.title': 'Sign in: {label}',
  'addAccount.signIn.body':
    'Finish signing in below. The sign-in happens in Claude Code itself; Dardanus never sees your password or tokens.',
  'addAccount.signIn.terminal': 'Sign-in terminal',
  'addAccount.signIn.starting': 'Starting the sign-in…',
  'addAccount.signIn.notYet': 'Not signed in yet. Finish the steps in the terminal, then check again.',
  'addAccount.signIn.ended': 'The sign-in program has ended.',
  'addAccount.signIn.reattached':
    'This sign-in was already running. Its earlier screen is not kept; it shows again when the CLI redraws.',
  'addAccount.check': 'Check sign-in',
  'addAccount.tryAgain': 'Try again',
  'addAccount.done': 'Done',
  'addAccount.result.signedIn': 'Signed in',
  'addAccount.result.signedInBody': '{label} is ready for new chats.',
  'addAccount.result.account': 'Account',
  'addAccount.result.method': 'Sign-in',
  'addAccount.result.expires': 'Sign-in expires',
  'addAccount.result.sameAccount':
    'This is the same account as {labels}: both share one set of usage limits.',
  'addAccount.result.mismatch': 'This sign-in can’t be used',
  'addAccount.result.mismatchBody':
    'Dardanus starts chats only with a subscription sign-in in this account’s own folder.',
  'addAccount.result.identityChanged': 'Signed in to a different account',
  'addAccount.result.identityChangedBody':
    'This account was signed in to another account or organization before. Use the new one only if you meant to switch.',
  'addAccount.result.acceptNew': 'Use the new account',
  'addAccount.result.notSignedIn': 'Not signed in',
  'addAccount.result.notSignedInBody': 'The sign-in did not finish. Try again to reopen the terminal.',

  'account.reloginTitle': 'Sign in again to your existing login?',
  'account.reloginBody':
    'This login is shared with your own terminal and editor. Signing in again here replaces it there too.',
  'account.reloginConfirm': 'Sign in again',

  'signIn.browser.title': 'Continue in your browser',
  'signIn.browser.body':
    'Claude Code opened your browser to sign in to {label}. Finish there; this window follows when you are done.',
  'signIn.browser.privacy':
    'The sign-in happens in Claude Code and your browser; Dardanus never sees your password, codes or tokens.',
  'signIn.browser.starting': 'Starting the sign-in…',
  'signIn.browser.waiting': 'Waiting for the sign-in to finish…',
  'signIn.browser.notYet': 'Not signed in yet. Finish in your browser, then check again.',
  'signIn.browser.ended': 'The sign-in program ended. Check the sign-in, or try again.',
  'signIn.browser.needsConsole':
    'The sign-in did not finish in the browser. Claude Code may need a console for it.',
  'signIn.browser.reattached': 'This sign-in was already running; finish it in your browser.',
  'signIn.console.open': 'Open sign-in console',
});
