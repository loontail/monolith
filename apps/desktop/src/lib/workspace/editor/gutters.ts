// What stands left of the text (files-editor.md 2.8): the numbers, and in the gap before the text the
// fold arrows, which show while the pointer is over the gutter and stay on folded lines. Lint marks
// come with a language server (lsp/features.ts) and stand left of the numbers.

import { foldGutter } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { gutter, lineNumbers } from '@codemirror/view';

const SVG = 'http://www.w3.org/2000/svg';
const DOWN = 'm6 9 6 6 6-6';
const RIGHT = 'm9 6 6 6-6 6';

/** The arrow of a line that folds: down while it is open, right while it is folded. */
function foldMark(open: boolean): HTMLElement {
  const mark = document.createElement('span');
  mark.className = 'cm-foldMark';
  if (!open) mark.dataset.folded = '';
  const icon = document.createElementNS(SVG, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', open ? DOWN : RIGHT);
  icon.append(path);
  mark.append(icon);
  return mark;
}

export const numbers = (): Extension => lineNumbers();

/** The gap with fold arrows. */
export const folds = (): Extension => foldGutter({ markerDOM: foldMark });

/** The gap of a text that does not fold. */
export const gap = (): Extension => gutter({ class: 'cm-gapGutter' });
