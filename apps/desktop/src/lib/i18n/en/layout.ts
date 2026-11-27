// English UI strings of the file viewer and the path links in a chat.

import { area } from './area';

// The key prefixes this area owns.
export const layout = area(['layout.'], {
  'layout.tab.unsaved': 'Unsaved changes',
  'layout.tab.openHint': 'Open {path} in a tab (Ctrl+click keeps it open)',
  'layout.viewer.loading': 'Loading…',
  'layout.viewer.failed': 'This file could not be read.',
  'layout.viewer.binary': 'This file is not text.',
});
