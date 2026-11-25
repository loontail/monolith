// English UI strings of the app: the window's own buttons, the Inbox, links.

import { area } from './area';

// The key prefixes this area owns.
export const app = area(['app.', 'window.', 'inbox.', 'link.', 'common.'], {
  'app.brand': 'Monolith',

  'window.minimize': 'Minimize',
  'window.maximize': 'Maximize',
  'window.restore': 'Restore down',
  'window.close': 'Close',

  'inbox.needsYou': 'Needs you',
  'inbox.empty': 'No chat needs you',
  'inbox.failed': 'The chats did not load',

  'link.title': 'Open this link?',
  'link.body': 'Check the address. It opens in your default browser.',
  'link.site': 'Site',
  'link.address': 'Full address',
  'link.open': 'Open in browser',
  'link.cancel': 'Cancel',
  'link.refused': 'This link cannot be opened: {reason}',
  'link.reason.tooLong': 'it is too long.',
  'link.reason.badCharacters': 'it contains spaces, control or invisible characters.',
  'link.reason.malformed': 'it is not a web address.',
  'link.reason.scheme': 'only http and https addresses open.',
  'link.reason.noHost': 'it has no site name.',
  'link.reason.credentials': 'it carries a user name or password.',
  'link.openFailed': 'The browser could not be started: {message}',

  'common.dismiss': 'Dismiss',
  'common.cancel': 'Cancel',
  'common.save': 'Save',
  'common.close': 'Close',
});
