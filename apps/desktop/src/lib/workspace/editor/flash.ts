// A short highlight of the lines a link opened at, or an outside change wrote (files-editor.md 2.8).

import { StateEffect, StateField, type Extension, type Text } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view';

/** How long lines stay lit. */
export const FLASH_MS = 700;
/** A change of more lines than these lights none: the whole file changed. */
const MAX_LINES = 5000;

/** The starts of the lines to light; null: none any more. */
export const flashLines = StateEffect.define<readonly number[] | null>({
  map: (value, changes) => value && value.map((at) => changes.mapPos(at)),
});

const deco = Decoration.line({ class: 'cm-flashLine' });

const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(flashLines)) continue;
      const starts = [...new Set((e.value ?? []).map((at) => tr.state.doc.lineAt(at).from))];
      next = Decoration.set(starts.sort((a, b) => a - b).map((at) => deco.range(at)));
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export const flash = (): Extension => field;

/** The line starts of the text ranges an outside change wrote. */
export function changedLines(doc: Text, ranges: readonly { from: number; to: number }[]): number[] {
  const out: number[] = [];
  for (const r of ranges) {
    const first = doc.lineAt(Math.min(r.from, doc.length)).number;
    const last = doc.lineAt(Math.min(Math.max(r.from, r.to - 1), doc.length)).number;
    for (let n = first; n <= last; n++) {
      out.push(doc.line(n).from);
      if (out.length > MAX_LINES) return [];
    }
  }
  return out;
}
