// English UI strings of the app: the window's own buttons.

import { area } from './area';

// The key prefixes this area owns.
export const app = area(['app.', 'window.', 'common.'], {
  'app.brand': 'Monolith',

  'window.minimize': 'Minimize',
  'window.maximize': 'Maximize',
  'window.restore': 'Restore down',
  'window.close': 'Close',

  'common.dismiss': 'Dismiss',
  'common.cancel': 'Cancel',
  'common.save': 'Save',
  'common.close': 'Close',
});
