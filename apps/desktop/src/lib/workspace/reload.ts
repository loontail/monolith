// Reload on an outside change (W3-14; spike-ide rec 18, S-IDE-2 rows 3.7-3.8): a clean
// buffer takes the disk's text by a bounded diff, so the cursor, the selection, folds and
// the scroll position survive. Never the diff's defaults (48 s on a re-indented 5 MB file)
// and never a plain whole-document replace (it loses the cursor). When the bounded diff
// gives up and returns a crude result (at most two changes spanning more than half the
// file), the text is replaced and every range is put back by line and column, plus the top
// line. The reload is one transaction, `userEvent: "reload.external"`, not in the undo
// history; the EOL map is rebuilt from the new text.

import { isolateHistory } from '@codemirror/commands';
import { diff } from '@codemirror/merge';
import {
  type ChangeSpec,
  EditorSelection,
  type EditorState,
  type StateEffect,
  type Text,
  Transaction,
  type TransactionSpec,
} from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { type EolKind, eolMapOf, setEols } from './eol';

/** spike-ide rec 18. */
export const RELOAD_DIFF = { scanLimit: 500, timeout: 100 } as const;
export const RELOAD_EVENT = 'reload.external';

export interface ReloadPlan {
  spec: TransactionSpec;
  /** The bounded diff gave up; ranges were put back by line and column. */
  crude: boolean;
  /** The changed text in the new document (for marks), empty for a crude result. */
  changed: { from: number; to: number }[];
}

/** CodeMirror's own line split (`\r\n`, `\r`, `\n`), joined with `\n`. */
export const normalize = (text: string): string => text.replace(/\r\n?/gu, '\n');

function lineColumn(doc: Text, pos: number): { line: number; col: number } {
  const line = doc.lineAt(Math.min(pos, doc.length));
  return { line: line.number, col: pos - line.from };
}

function at(doc: Text, where: { line: number; col: number }): number {
  const line = doc.line(Math.min(Math.max(1, where.line), doc.lines));
  return line.from + Math.min(where.col, line.length);
}

/**
 * The transaction that makes `state` show `text` (the file as read, with its own breaks).
 * `topLine` is the first visible line, kept when the ranges go back by line and column.
 */
export function planReload(
  state: EditorState,
  text: string,
  options: { topLine?: number; fallbackEol?: EolKind; edit?: boolean; restore?: boolean } = {},
): ReloadPlan {
  const old = state.doc.toString();
  const fresh = normalize(text);
  // An edit (Compare's result) maps the breaks through its changes instead of re-reading them.
  const eols = options.edit ? [] : [setEols.of(eolMapOf(text, options.fallbackEol))];
  // A draft that comes back (`restore`) is an edit of the user's: one step of the history, with
  // the draft's own breaks.
  const annotations = options.edit
    ? [Transaction.userEvent.of('input.compare')]
    : options.restore
      ? [Transaction.userEvent.of('input.restore'), isolateHistory.of('full')]
      : [Transaction.userEvent.of(RELOAD_EVENT), Transaction.addToHistory.of(false)];
  if (old === fresh) return { spec: { effects: eols, annotations }, crude: false, changed: [] };
  const changes = diff(old, fresh, RELOAD_DIFF);
  const span = changes.reduce((sum, c) => sum + (c.toA - c.fromA), 0);
  const crude = changes.length <= 2 && span > old.length / 2;
  if (!crude) {
    const specs: ChangeSpec[] = changes.map((c) => ({
      from: c.fromA,
      to: c.toA,
      insert: fresh.slice(c.fromB, c.toB),
    }));
    return {
      spec: { changes: specs, effects: eols, annotations },
      crude: false,
      changed: changes.map((c) => ({ from: c.fromB, to: c.toB })),
    };
  }
  // Crude: replace, then put each range back by line and column.
  const ranges = state.selection.ranges.map((r) => ({
    anchor: lineColumn(state.doc, r.anchor),
    head: lineColumn(state.doc, r.head),
  }));
  const next = state.toText(fresh);
  const selection = EditorSelection.create(
    ranges.map((r) => EditorSelection.range(at(next, r.anchor), at(next, r.head))),
    state.selection.mainIndex,
  );
  const effects: StateEffect<unknown>[] = [...eols];
  if (options.topLine)
    effects.push(EditorView.scrollIntoView(at(next, { line: options.topLine, col: 0 }), { y: 'start' }));
  return {
    spec: { changes: { from: 0, to: old.length, insert: next }, selection, effects, annotations },
    crude: true,
    changed: [],
  };
}
