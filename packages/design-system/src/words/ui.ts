// The words of the kit itself, in English: what a component says on its own (Close, Copy, the
// calendar's and a media viewer's words, the names of states and of Git's letters). Every other word
// a component shows comes to it as a prop.

export const UI_WORDS = {
  'ui.close': 'Close',
  'ui.clear': 'Clear',
  'ui.back': 'Back',
  'ui.more': 'More',
  'ui.loading': 'Loading…',
  'ui.tryAgain': 'Try again',
  'ui.details': 'Details',
  'ui.copy': 'Copy',
  'ui.copied': 'Copied',
  // The clipboard refused: a Copy's tooltip, a menu row's notice, the editor's Cut and Paste.
  'ui.clipboardFailed': 'The clipboard could not be used.',
  'ui.nothingMatches': 'Nothing matches',
  'ui.nothingToChoose': 'Nothing to choose',
  'ui.remember': 'Remember',
  'ui.cancel': 'Cancel',
  'ui.undo': 'Undo',
  'ui.showMore': 'Show more',
  'ui.showAll': 'Show all',
  // The media viewer (`MediaViewer`): "3 / 12" is the one shown of all of them.
  'ui.media.previous': 'Previous',
  'ui.media.next': 'Next',
  'ui.media.failed': 'The picture cannot be shown',
  'ui.media.counter': '{at} / {count}',
  'ui.media.all': 'All media',
  'ui.media.zoom': 'Zoom',
  'ui.media.zoomIn': 'Zoom in',
  'ui.media.zoomOut': 'Zoom out',
  'ui.media.fit': 'Fit',
  'ui.media.actualFrom': '{percent}, actual size',
  // A file of the tree with edits that are not on disk, and a folder with changed files in it.
  'ui.unsaved': 'Unsaved',
  // The line between two columns of a table's head, which resizes one (`ColumnHeads`).
  'ui.columns.width': 'Width of {column}',
  // What a mark is called (`StateMark`).
  'ui.mark.working': 'Working',
  'ui.mark.needsYou': 'Needs you',
  'ui.mark.result': 'New result',
  'ui.mark.done': 'Finished',
  'ui.mark.failed': 'Failed',
  'ui.mark.stopped': 'Stopped',
  'ui.mark.available': 'Available',
  'ui.mark.off': 'Off',
  // Where a branch's pill says it is (`RefPill`), by its marks.
  'ui.ref.current': 'Checked out',
  'ui.ref.failed': 'Failed',
  'ui.ref.local': 'Here',
  'ui.ref.remote': 'On its remote',
  'ui.ref.worktree': 'In another worktree',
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
  // A calendar (`Calendar`): its arrows, the titles that open the months and the years.
  'ui.calendar.previousMonth': 'Previous month',
  'ui.calendar.nextMonth': 'Next month',
  'ui.calendar.previousYear': 'Previous year',
  'ui.calendar.nextYear': 'Next year',
  'ui.calendar.earlierYears': 'Earlier years',
  'ui.calendar.laterYears': 'Later years',
  'ui.calendar.chooseMonth': 'Choose a month of {year}',
  'ui.calendar.chooseYear': 'Choose a year',
  'ui.calendar.years': '{from} – {to}',
} as const;
