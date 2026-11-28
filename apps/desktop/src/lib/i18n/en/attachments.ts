// English UI strings for stored images: thumbnails in user messages and tool rows, and the chat's
// media viewer.

import { area } from './area';

// The key prefixes this area owns.
export const attachments = area(['attachment.'], {
  'attachment.missing': 'Image not kept',
  'attachment.missingHint': 'This image is no longer stored: the chat outgrew its image space.',
  'attachment.toolImage': 'Image {index} from the tool result',
  'attachment.enlarge': 'Show larger',
  'attachment.shrink': 'Show smaller',
  // The chat's media viewer: every picture of the chat, and what can be done with the one shown.
  'attachment.viewer': 'Images of the chat',
  'attachment.copy': 'Copy image',
  'attachment.saveAs': 'Save as…',
  'attachment.saved': 'Saved',
  'attachment.saveFailed': 'The image could not be saved',
  'attachment.showInFiles': 'Show in the Files panel',
  'attachment.openDefault': 'Open in the default app',
});
