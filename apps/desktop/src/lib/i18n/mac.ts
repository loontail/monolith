// The words that differ on macOS: Finder for Explorer, the Trash for the Recycle Bin, System
// Settings for Windows' settings, a Mac's users for Windows accounts. `translate` takes them over
// the dictionary while the window runs on macOS; every other key reads as on Windows. Same keys
// and the same {placeholders} as the reference (checked by i18n.test.ts).

import type { MessageKey } from './en';

export const MAC_WORDS: Readonly<Partial<Record<MessageKey, string>>> = {
  'browser.settings.stayHint': 'Other programs of your Mac account can read kept sign-ins',
  'file.git.notTrusted': 'Its repository belongs to another user of this Mac.',
  'git.state.foreign': 'It belongs to another user of this Mac.',
  'git.state.foreignFull': '{path} belongs to another user of this Mac, so Git refuses to work in it.',
  'git.state.refused.unavailable': 'It is gone, or macOS does not let Monolith open it.',
  'git.fail.longPath': 'A path is too long for macOS.',
  'git.fail.notTrusted': 'It belongs to another user of this Mac.',
  'gitProfiles.error.noKeychain': 'The keychain could not keep the sign-in',
  'git.menu.explorer': 'Show in Finder',
  'git.dialog.discardNew': 'New files go to the Trash.',
  'files.reveal': 'Show in Finder',
  'files.tooLarge': 'This folder is too large to check before moving it. Use Finder.',
  'files.noBin': 'This volume has no Trash, so nothing was deleted.',
  'files.deleteTitle': 'Move to the Trash?',
  'files.deleteConfirm': 'Move to Trash',
  'files.clashBin': 'The files there go to the Trash.',
  'files.archive.replaced': '{n} replaced: the old copies are in the Trash.',
  'files.archive.replacedOne': '1 replaced: the old copy is in the Trash.',
  'files.archive.partialUndo':
    'Undo cannot bring back the replaced files too large to keep: they stay in the Trash.',
  'files.archive.undoneWords': '{removed} went to the Trash, {restored} came back.',
  'files.archive.ask.bin': 'The files there go to the Trash. Folders keep what they hold.',
  'lifetime.autostart': 'Open at login',
  'lifetime.autostart.offInWindows': 'Turned off in System Settings',
  'lifetime.autostart.refused': 'macOS refused: {reason}',
  'lifetime.openWindowsSettings': 'Open System Settings',
  // A Mac has no tray: the icon stands in the menu bar.
  'lifetime.keepInTray': 'Keep working in the menu bar',
  'notify.offInWindows': 'Notifications are off for Monolith in System Settings',
  'lifecycle.showInExplorer': 'Show in Finder',
  'paths.menu.explorer': 'Show in Finder',
  'paths.reveal.explorer': 'Show in Finder',
  'project.reveal': 'Open in Finder',
  'tools.error.noRecycleBin': 'This volume has no Trash.',
  'shell.problem.foldersNotProtected': 'Some data folders could not be locked to your account.',
  'settings.keys.reserved': 'macOS keeps this one',
  'settings.projects.foreign': 'Owned by another user of this Mac, trusted',
  'settings.projects.foreign.list': 'Folders of other users of this Mac',
  'worktree.problem.gitMissing': 'git was not found',
  'git.state.gitMissing': 'Git is not installed: install the Command Line Tools or Git from Homebrew',
  'file.git.missing': 'Git is not installed: install the Command Line Tools or Git from Homebrew.',
};
