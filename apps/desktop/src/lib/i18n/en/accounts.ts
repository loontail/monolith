// English UI strings for accounts: the account menu, Add account and the browser sign-in.

import { area } from './area';

// The key prefixes this area owns.
export const accounts = area(['account.', 'addAccount.', 'signIn.'], {
  'account.add': 'Add account',
  'account.addMenu': 'Add account…',
  'account.menuFor': 'Account menu: {label}, {state}',
  'account.footerLabel': 'Default for new chats',
  'account.signedIn': 'Signed in',
  'account.settings': 'Settings',
  'account.about': 'About Monolith',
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
    'Monolith signs the account out first, then deletes its folder. Its chats stay readable; it cannot start new ones.',
  'account.removeDefaultBody':
    'Monolith forgets this sign-in. Your Claude Code sign-in and its folder stay exactly as they are.',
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
  'account.error.projectDefault': 'The project’s account could not be saved: {message}',
  'account.error.kind': 'The account kind could not be saved: {message}',
  'account.error.feature': 'The setting could not be saved: {message}',
  'account.checklist.title': 'Show Claude’s checklist',
  'account.checklist.body':
    'Gives Claude its task tools, so it keeps a checklist you can follow in the Activity tab. It uses a little more context in every turn. Off by default; applies when a chat starts next.',
  'account.checklist.switch': 'Show Claude’s checklist for {label}',

  // The home composer's account chip (W3-04, profiles.md 3.2): this draft only.
  'account.chip.heading': 'Account for this chat',
  'account.chip.label': 'Account: {account}, {reason}',
  'account.chip.projectDefault': 'Use {account} for every new chat in “{project}”',
  'account.chip.folderRules': 'Folder rules…',
  'account.chip.signInTo': 'Sign in to {account}',
  'account.reason.pick': 'Picked for this chat',
  'account.reason.project': 'Project default',
  'account.reason.rule': 'Folder rule {pattern}',
  'account.reason.recent': 'Last used in this project',
  'account.reason.default': 'Default for new chats',
  'account.reason.first': 'First signed-in account',
  'account.contradiction.project':
    '“{project}” is set to use {expected}. This chat will run under {picked} and its data terms.',
  'account.contradiction.rule':
    '“{project}” is set to use {expected} (folder rule {pattern}). This chat will run under {picked} and its data terms.',
  'account.contradiction.use': 'Use {account}',
  'account.contradiction.keep': 'Keep {account}',
  'account.modelDropped':
    'The model you picked is not offered for {account}, so this chat starts on the account’s default model.',

  // The open chat's account chip and header menu (profiles.md 3.3).
  'account.chat.heading': 'This chat runs under',
  'account.chat.folder': 'Its history lives in {account}’s folder.',
  'account.chat.continueElsewhere': 'Continue in another account…',
  'account.chat.comingSoon': 'Coming soon',
  'account.chat.settings': 'Account settings…',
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

  // The footer overview (profiles.md 3.8): identities, never capacity.
  'account.footer.accounts': 'Accounts',
  'account.footer.newChatsUse': 'New chats use',
  'account.footer.working': '{count} working',
  'account.footer.needsYou': '{count} need you',
  'account.footer.idle': 'No chats running',

  // Settings › Accounts › Folder rules (profiles.md 3.6).
  'account.rules.title': 'Folder rules',
  'account.rules.body':
    'New chats in a matching folder start with its account. The longest matching folder wins; a project’s own account and a pick in the composer come first.',
  'account.rules.add': 'Add rule',
  'account.rules.folder': 'Folder',
  'account.rules.placeholder': 'D:\\work\\**',
  'account.rules.account': 'Account',
  'account.rules.warn': 'Warn when another account is used here',
  'account.rules.remove': 'Remove rule {n}',
  'account.rules.save': 'Save rules',
  'account.rules.saved': 'Saved',
  'account.rules.empty': 'No folder rules yet.',
  'account.rules.help': '* stands for part of one folder name, ** for any folders below.',
  'account.rules.removed': '{label} (removed)',
  'account.rules.error': 'The rules were not saved: {message}',
  'account.rules.duplicate': 'Two rules name this folder.',
  'account.rules.problem.empty': 'Enter a folder.',
  'account.rules.problem.tooLong': 'The folder is too long.',
  'account.rules.problem.notAbsolute': 'Use a full folder, such as D:\\work\\** or \\\\server\\share\\**.',
  'account.rules.problem.badSegment': 'A folder name is empty, “.” or “..”.',
  'account.rules.problem.badCharacter': 'The folder has a character Windows paths cannot have.',
  'account.rules.problem.badGlobstar': '** stands only as a whole folder name.',
  'account.rules.problem.wildcardRoot': 'The drive or share cannot have wildcards.',

  // Each account's kind (profiles.md 3.6, T12): a hint from the plan, confirmed by the user.
  'account.kind.personal': 'Personal',
  'account.kind.organization': 'Organization',
  'account.kind.unknown': 'Kind not confirmed',
  'account.kind.detected': 'Detected: {plan}',
  'account.kind.menu': 'Account kind…',
  'account.kind.confirm': 'Confirm kind',
  'account.kind.title': 'What kind of account is {label}?',
  'account.kind.body':
    'Continuing a chat in another account later warns about the data terms that apply. Claude Code reports the plan only as a hint; you decide.',
  'account.kind.personalBody': 'Your own subscription, such as Pro or Max.',
  'account.kind.organizationBody':
    'A Team or Enterprise account an organization manages: its retention and its admins’ access apply.',
  'account.kind.suggested': 'Suggested by the plan',
  'account.kind.zdr': 'Does the organization use zero data retention?',
  'account.kind.hipaa': 'Is the organization set up for HIPAA?',
  'account.kind.yes': 'Yes',
  'account.kind.no': 'No',
  'account.kind.dontKnow': 'I don’t know',
  'account.kind.save': 'Confirm',
  'account.kind.zdrShort': 'zero data retention',
  'account.kind.hipaaShort': 'HIPAA',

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
    'Finish signing in below. The sign-in happens in Claude Code itself; Monolith never sees your password or tokens.',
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
    'Monolith starts chats only with a subscription sign-in in this account’s own folder.',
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
    'The sign-in happens in Claude Code and your browser; Monolith never sees your password, codes or tokens.',
  'signIn.browser.starting': 'Starting the sign-in…',
  'signIn.browser.waiting': 'Waiting for the sign-in to finish…',
  'signIn.browser.notYet': 'Not signed in yet. Finish in your browser, then check again.',
  'signIn.browser.ended': 'The sign-in program ended. Check the sign-in, or try again.',
  'signIn.browser.needsConsole':
    'The sign-in did not finish in the browser. Claude Code may need a console for it.',
  'signIn.browser.reattached': 'This sign-in was already running; finish it in your browser.',
  'signIn.console.open': 'Open sign-in console',
});
