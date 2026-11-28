// English UI strings of the primitives themselves (components/ui). Every
// other word a primitive shows comes to it as a prop.

import { area } from './area';

// The key prefixes this area owns.
export const ui = area(['ui.'], {
  'ui.close': 'Close',
  'ui.clear': 'Clear',
  'ui.back': 'Back',
  'ui.more': 'More',
  'ui.loading': 'Loading…',
  'ui.tryAgain': 'Try again',
  'ui.details': 'Details',
  'ui.copy': 'Copy',
  'ui.copied': 'Copied',
  'ui.nothingMatches': 'Nothing matches',
  'ui.nothingToChoose': 'Nothing to choose',
  'ui.remember': 'Remember',
  'ui.cancel': 'Cancel',
  'ui.undo': 'Undo',
  'ui.showMore': 'Show more',
  'ui.showAll': 'Show all',
  // The line between two columns of a table's head, which resizes one (`ColumnHeads`).
  'ui.columns.width': 'Width of {column}',
  'ui.lightbox.previous': 'Previous picture',
  'ui.lightbox.next': 'Next picture',
  'ui.lightbox.failed': 'The picture cannot be shown',
  // A file of the tree with edits that are not on disk, and a folder with changed files in it.
  'ui.unsaved': 'Unsaved',
  // What a mark is called (`StateMark`).
  'ui.mark.working': 'Working',
  'ui.mark.needsYou': 'Needs you',
  'ui.mark.result': 'New result',
  'ui.mark.done': 'Finished',
  'ui.mark.failed': 'Failed',
  'ui.mark.stopped': 'Stopped',
  'ui.mark.available': 'Available',
  'ui.mark.off': 'Off',
  // What Git's letters are called (`StatusLetter`); only the letter is shown.
  'ui.status.modified': 'Modified',
  'ui.status.typeChanged': 'Type changed',
  'ui.status.added': 'Added',
  'ui.status.deleted': 'Deleted',
  'ui.status.renamed': 'Renamed',
  'ui.status.copied': 'Copied',
  'ui.status.untracked': 'Untracked',
  'ui.status.conflict': 'Conflict',
  'ui.status.inside': 'Changed inside',
  // A row of a diff.
  'ui.status.removed': 'Removed',
  // Where a renamed or copied file came from, in the letter's tooltip.
  'ui.status.from': '{from} -> {to}',
});
