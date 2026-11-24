// English UI strings for the viewer frames (W4-01): the PDF viewer's toolbar and the static
// HTML view. The frames themselves show no text of their own.

import { area } from './area';

export const viewers = area(['frame.'], {
  'frame.unavailable.notBuilt':
    'The PDF and HTML viewers are not part of this build. Open the file with its own app.',
  'frame.unavailable.noHandler': 'The PDF and HTML viewers could not start. Open the file with its own app.',
  'frame.loading': 'Opening…',
  'frame.error.invalid': 'This file could not be read as a PDF.',
  'frame.error.tooLarge': 'This file is too large to show here.',
  'frame.error.unreadable': 'This file could not be read.',
  'frame.error.render': 'This file could not be shown.',
  'frame.pdf.thumbs': 'Pages',
  'frame.pdf.previous': 'Previous page',
  'frame.pdf.next': 'Next page',
  'frame.pdf.pageNumber': 'Page number',
  'frame.pdf.of': 'of {pages}',
  'frame.pdf.zoomOut': 'Zoom out',
  'frame.pdf.zoomIn': 'Zoom in',
  'frame.pdf.zoom': 'Zoom',
  'frame.pdf.zoomAuto': 'Automatic',
  'frame.pdf.zoomWidth': 'Page width',
  'frame.pdf.zoomFit': 'Whole page',
  'frame.pdf.rotate': 'Rotate',
  'frame.pdf.find': 'Find in document',
  'frame.pdf.findPrevious': 'Previous match',
  'frame.pdf.findNext': 'Next match',
  'frame.pdf.matches': '{current} of {total}',
  'frame.pdf.noMatch': 'No match',
  'frame.pdf.wrapped': 'Continued from the start',
  'frame.pdf.password': 'This PDF is protected by a password.',
  'frame.pdf.wrongPassword': 'That password is not right.',
  'frame.pdf.passwordLabel': 'Password',
  'frame.pdf.unlock': 'Open',
  'frame.pdf.streamed': 'Read in parts',
  'frame.html.note': 'Static view: scripts and network are off.',
  'frame.html.blocked': '{count} remote resources not loaded',
  'frame.html.blockedOne': '1 remote resource not loaded',
  'frame.html.removed': '{count} scripts and active parts removed',
  'frame.html.tooLarge': 'This page is too large to show here. Open it as text.',
});
