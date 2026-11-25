// English UI strings for the app's own lifetime (ADR 0027, docs/design/attention.md): the rows
// "Window" and "Notify when" of Settings, a limit's reset, and the quit dialog. The Windows
// notifications' own text is built by the core (notifications.rs). No string offers or names
// another account (C5); a limit's names its own.

import { area } from './area';

// The key prefixes this area owns.
export const lifetime = area(['lifetime.', 'notify.', 'quit.'], {
  'lifetime.window': 'Window',
  'lifetime.autostart': 'Open when Windows starts',
  'lifetime.autostart.offInWindows': 'Turned off in Windows settings',
  'lifetime.autostart.refused': 'Windows refused: {reason}',
  'lifetime.keepInTray': 'Keep working in the tray',
  'lifetime.openWindowsSettings': 'Open Windows settings',

  'notify.group': 'Notify when',
  'notify.needsYou': 'A chat needs you',
  'notify.finished': 'A chat finished',
  'notify.limitResets': 'A limit resets',
  'notify.offInWindows': 'Windows notifications are off for Monolith',
  'notify.unsupported': 'Notifications work only in the installed app',
  // The notice while the window has the focus; the same words as Windows' notification.
  'notify.limitReset': '{account}: the limit has reset',
  'notify.limitResetModel': '{account}: the {model} limit has reset',

  'quit.command': 'Quit Monolith',
  'quit.title': 'Quit Monolith?',
  'quit.body': 'What a quit would stop or lose.',
  'quit.newChat': 'New chat',
  'quit.works': 'Works',
  'quit.needsYou': 'Needs you',
  'quit.more': '+{count}',
  'quit.background': 'Background work',
  'quit.watcher': 'A watcher',
  'quit.schedule': 'Schedule',
  'quit.scheduleAt': 'Schedule {time}',
  'quit.file.unsaved': 'Not saved',
  'quit.file.saving': 'Saving…',
  'quit.file.agent': 'An agent writes it',
  'quit.file.conflict': 'Changed on disk',
  'quit.file.deleted': 'Deleted on disk',
  'quit.file.readOnly': 'Read-only',
  'quit.file.failed': 'Could not be saved',
  'quit.stop': 'Stop and quit',
  'quit.save': 'Save and quit',
  'quit.saveStop': 'Save, stop and quit',
  'quit.dontSave': 'Don’t save',
  'quit.saving': 'Saving…',
  'quit.stopping': 'Stopping…',
  'quit.failed': 'Monolith did not quit: {reason}',
});
