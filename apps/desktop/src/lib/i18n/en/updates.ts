// English UI strings for the app's own update: the notice at the foot of the side bar and what
// Settings › About says of it. A failure is worded by the core's code (lib/updates/model.ts).

import { area } from './area';

// The key prefixes this area owns.
export const updates = area(['update.'], {
  'update.available': 'Update {version} available',
  'update.ready': 'Update {version} is ready',
  'update.restart': 'Restart to update',
  'update.downloading': 'Downloading update {version}',
  'update.received': '{bytes} received',
  'update.progressLabel': 'Download of the update',
  'update.restarting': 'Restarting to update to {version}',
  'update.failed': 'Update {version} was not installed',
  'update.failed.offline': 'It could not be downloaded: {reason}',
  'update.failed.badFeed': 'Its release does not hold what it should: {reason}',
  'update.failed.badSignature': 'Its signature does not match the key of Monolith, so it was left out.',
  'update.failed.readOnly':
    'Monolith runs from its disk image. Drag it to Applications, open it from there and update again.',
  'update.failed.translocated':
    'macOS runs this Monolith from a temporary copy. Move it to Applications in Finder, open it from there and update again.',
  'update.failed.notAllowed': 'Replacing Monolith was not allowed.',
  'update.failed.previousKept': 'The previous Monolith could not be put back: {reason}',
  'update.failed.other': '{reason}',
});
