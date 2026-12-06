// English UI strings for the app's own lifetime: the rows "Window" and "Notify when" of Settings, a
// limit's reset, and the quit dialog. The Windows notifications' own text is built by the core
// (notifications.rs). No string offers or names another account (hard constraint 5); a limit's names
// its own.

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

  'quit.title': 'Quit Monolith?',
  // The same question before a restart into the app's update.
  'quit.update.title': 'Restart to update?',
  'quit.update.stop': 'Stop and restart',
  'quit.update.save': 'Save and restart',
  'quit.update.saveStop': 'Save, stop and restart',
  'quit.update.stopping': 'Restarting…',
  'quit.update.failed': 'Monolith did not restart: {reason}',
  'quit.newChat': 'New chat',
  'quit.works': 'Working',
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
