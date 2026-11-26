// Line ranges as composer drafts (files-editor.md 2.8): "Add to message" on an editor's selection
// becomes `@<path>#<a>-<b>`. Monolith only writes the text into the draft (C4): what the box shows
// is what is sent, and only with Send.

import type { EditorState } from '@codemirror/state';

export interface LineRange {
  /** 1-based, both included. */
  from: number;
  to: number;
}

/** The lines the main selection covers: a selection that ends before a line's text leaves it out. */
export function selectedLines(state: Pick<EditorState, 'doc' | 'selection'>): LineRange {
  const sel = state.selection.main;
  const first = state.doc.lineAt(sel.from);
  const last = state.doc.lineAt(sel.to);
  const to = !sel.empty && sel.to === last.from && last.number > first.number ? last.number - 1 : last.number;
  return { from: first.number, to };
}

/** `@src/main.rs#3-7`, quoted when the path holds a space. */
export function rangeMention(path: string, range: LineRange): string {
  const text = `${path}#${range.from}-${range.to}`;
  return /\s/u.test(path) ? `@"${text}"` : `@${text}`;
}
