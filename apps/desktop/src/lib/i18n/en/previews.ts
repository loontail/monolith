// English UI strings for the chat's previews (W3-06b): the preview tab's viewers, the path menu
// and the document attachments.

import { area } from './area';

// The key prefixes this area owns.
export const previews = area(['preview.', 'paths.', 'attachDoc.'], {
  'preview.image.fit': 'Fit',
  'preview.image.zoomIn': 'Zoom in',
  'preview.image.zoomOut': 'Zoom out',
  'preview.image.checker': 'Checkerboard behind transparency',
  'preview.image.failed': 'This image could not be shown.',
  'preview.media.failed': 'This file could not be played.',
  'preview.media.unsupported': 'The player does not support this format. Open it with its own app.',
  'preview.media.maybe': 'This format may not play here',
  'preview.markdown.tooLarge': 'This Markdown file is too large to render. Open it as text.',
  'preview.json.tooLarge': 'This file is larger than {size}. Open it as text.',
  'preview.json.error': 'This is not valid JSON.',
  'preview.json.errorAt': 'This is not valid JSON (line {line}, column {column}).',
  'preview.json.expand': 'Expand',
  'preview.json.collapse': 'Collapse',
  'preview.json.keys': '{count} keys',
  'preview.json.key': '{count} key',
  'preview.json.items': '{count} items',
  'preview.json.item': '{count} item',
  'preview.json.value': 'A single value',
  'preview.json.more': 'Show more ({shown} of {total})',
  'preview.table.column': 'Column {n}',
  'preview.table.cut': 'Some cells were cut',
  'preview.lines.follow': 'Follow',
  'preview.hex.inspector': 'Inspector',
  'preview.hex.pick': 'Click a byte to read it.',
  'preview.hex.little': 'Little-endian',
  'preview.hex.big': 'Big-endian',
  'preview.hex.offset': 'Offset {offset}',
  'preview.external.note':
    'Monolith does not show this kind of file yet. Open it with its own app, or look at its bytes.',
  'preview.external.bytes': 'Show bytes',

  'paths.menu.open': 'Open',
  'paths.menu.attach': 'Add to message',
  'paths.menu.explorer': 'Show in Explorer',
  'paths.menu.copyPath': 'Copy path',
  'paths.menu.copyRelative': 'Copy relative path',
  'paths.open.executable': 'Windows would run this file. Use Show in Explorer instead.',
  'paths.open.notInstalled': '{app} is not installed.',
  'paths.open.folder': 'A folder opens in Explorer.',
  'paths.open.failed': 'The file could not be opened.',
  'paths.copied': 'Copied.',
  'paths.copyFailed': 'The clipboard could not be used.',

  'attachDoc.pdf': 'PDF, sent as a document',
  'attachDoc.text': 'Text, sent as a document',
  'attachDoc.image': 'Image',
  'attachDoc.tip': '{name} · {size} · {kind}',
});
