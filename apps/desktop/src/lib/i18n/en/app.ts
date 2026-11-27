// English UI strings of the app: the window's own buttons, the Inbox.

import { area } from './area';

// The key prefixes this area owns.
export const app = area(['app.', 'window.', 'inbox.', 'common.'], {
  'app.brand': 'Monolith',

  'window.minimize': 'Minimize',
  'window.maximize': 'Maximize',
  'window.restore': 'Restore down',
  'window.close': 'Close',

  'inbox.needsYou': 'Needs you',
  'inbox.empty': 'No chat needs you',
  'inbox.failed': 'The chats did not load',

  'common.dismiss': 'Dismiss',
  'common.cancel': 'Cancel',
  'common.save': 'Save',
  'common.close': 'Close',
});
