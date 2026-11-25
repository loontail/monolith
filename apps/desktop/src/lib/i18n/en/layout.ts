// English UI strings for the window's layout (W3-13 phase B, docs/design/ide-layout.md): the
// title bar's tabs, the context panel's sections and the Files view, the file viewer and
// the path links in a chat.

import { area } from './area';

// The key prefixes this area owns.
export const layout = area(['layout.'], {
  'layout.tabs': 'Open tabs',
  'layout.tab.close': 'Close',
  'layout.tab.closeNamed': 'Close {name}',
  'layout.tab.closeOthers': 'Close others',
  'layout.tab.closeRight': 'Close to the right',
  'layout.tab.keep': 'Keep open',
  'layout.tab.copyPath': 'Copy path',
  'layout.tab.more': '{count} more tabs',
  'layout.tab.unsaved': 'Unsaved changes',
  'layout.tab.newChat': 'New chat',
  'layout.tab.openHint': 'Open {path} in a tab (Ctrl+click keeps it open)',
  'layout.chatTab.menu': 'Chat menu',
  'layout.chatTab.details': 'Session details',
  'layout.chatTab.rename': 'Chat title',
  'layout.panel': 'Context',
  'layout.panel.resize': 'Resize the panel',
  'layout.files': 'Files',
  'layout.git': 'Git',
  'layout.search': 'Search',
  'layout.files.root': 'Folder',
  'layout.files.refresh': 'Look again',
  'layout.files.loading': 'Loading…',
  'layout.files.empty': 'This folder is empty.',
  'layout.files.failed': 'This folder could not be read.',
  'layout.files.refused.dataRoot':
    "This folder is inside Monolith's data folder, so Monolith shows no files there.",
  'layout.files.refused.denied':
    'Monolith does not open this folder, so it shows no files there. The folder is protected, or it links to a place Monolith does not read.',
  'layout.files.refused.unavailable':
    'This folder is gone or could not be read, so Monolith shows no files there.',
  'layout.files.truncated': 'Only the first entries are listed.',
  'layout.viewer.loading': 'Loading…',
  'layout.viewer.failed': 'This file could not be read.',
  'layout.viewer.binary': 'This file is not text.',
  'layout.viewer.readOnly': 'Read-only',
  'layout.viewer.gone': 'This file is no longer there.',
  'layout.diff.open': 'Open as a tab',
  'layout.link.open': 'opens it in a tab',
  'layout.link.click': 'Click',
  'layout.link.keep': 'Ctrl+click',
  'layout.link.keepHint': 'keeps the tab open',
});
