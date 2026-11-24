// Marks in the editor (W3-14; ide-layout.md §7, §9): a 3 px bar in the gutter beside the
// lines an outside change (an agent's edit, another program) put into the buffer, kept
// while the tab lives and mapped through edits; and a short highlight of the line a path
// link opened at. Who made a change is W4-03's (attribution); these marks only say that
// the disk changed there.

import { RangeSet, StateEffect, StateField, type Extension, type Text } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, GutterMarker, gutter } from '@codemirror/view';

class ChangedMarker extends GutterMarker {
  override elementClass = 'cm-changed';
  override toDOM(): Node {
    const el = document.createElement('div');
    el.className = 'cm-changed';
    el.title = 'Changed on disk';
    return el;
  }
}
const changed = new ChangedMarker();

/** Lines (by their start) an outside change touched, added to the earlier ones. */
export const markChanged = StateEffect.define<readonly number[]>();
export const clearChanged = StateEffect.define<null>();

const changedField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(clearChanged)) next = RangeSet.empty;
      if (e.is(markChanged) && e.value.length)
        next = next.update({ add: [...new Set(e.value)].sort((a, b) => a - b).map((p) => changed.range(p)) });
    }
    return next;
  },
});

/** The line starts of the text ranges an outside change wrote (capped: a rewrite marks none). */
export function changedLineStarts(
  doc: Text,
  ranges: readonly { from: number; to: number }[],
  cap = 5000,
): number[] {
  const out: number[] = [];
  for (const r of ranges) {
    const first = doc.lineAt(Math.min(r.from, doc.length)).number;
    const last = doc.lineAt(Math.min(Math.max(r.from, r.to - 1), doc.length)).number;
    for (let n = first; n <= last; n++) {
      out.push(doc.line(n).from);
      if (out.length > cap) return [];
    }
  }
  return out;
}

/** The flash of a line a link opened at. */
export const flashLine = StateEffect.define<number | null>();
const flashDeco = Decoration.line({ class: 'cm-flashLine' });
const flashField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(flashLine))
        next = e.value === null ? Decoration.none : Decoration.set([flashDeco.range(e.value)]);
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function marks(): Extension {
  return [
    changedField,
    gutter({ class: 'cm-changeBar', markers: (view) => view.state.field(changedField) }),
    flashField,
  ];
}
