// English UI strings for stored images (W2-09): thumbnails in user messages and tool rows.

import { area } from './area';

// The key prefixes this area owns.
export const attachments = area(['attachment.'], {
  'attachment.missing': 'Image not kept',
  'attachment.missingHint':
    'This image is no longer stored: the chat outgrew its image space, or retention removed it.',
  'attachment.toolImage': 'Image {index} from the tool result',
  'attachment.enlarge': 'Show larger',
  'attachment.shrink': 'Show smaller',
});
