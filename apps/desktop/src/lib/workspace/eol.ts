// The EOL map (W3-14, docs/design/ide-program.md "Line endings: preserved per line"):
// CodeMirror keeps lines without their breaks, so this state field holds each line's own
// break (CRLF, LF or CR), built from the file's text at load and mapped through every
// change. Unchanged lines keep their own break; a break the user types or pastes gets the
// file's majority kind (W4-02's EditorConfig decides later). Saving joins the lines with
// their own breaks, and the final newline stays as it was (CodeMirror's last, empty line).
// The only way to convert breaks is W4-02's explicit "Change EOL" command.
//
// Undo and redo restore the exact kinds: every transaction that removes breaks leaves
// their kinds in the history (`invertedEffects`), keyed by the end of the line each break
// follows, so the inverse change gets them back.

import { invertedEffects, isolateHistory } from '@codemirror/commands';
import {
  type ChangeSet,
  EditorState,
  type Extension,
  StateEffect,
  StateField,
  type Text,
  Transaction,
} from '@codemirror/state';

export type EolKind = 'lf' | 'crlf' | 'cr';

/** Stored codes (one byte per break). */
const LF = 1;
const CRLF = 2;
const CR = 3;
const CODES: Readonly<Record<EolKind, number>> = { lf: LF, crlf: CRLF, cr: CR };
const KINDS: readonly (EolKind | null)[] = [null, 'lf', 'crlf', 'cr'];
const BYTES: readonly string[] = ['', '\n', '\r\n', '\r'];

/** The breaks of a document: `breaks[i]` follows line `i + 1` (so there are `lines - 1`). */
export interface EolMap {
  readonly breaks: Uint8Array;
  /** The kind a typed or pasted break gets: the file's majority (W4-02: EditorConfig). */
  readonly fallback: EolKind;
}

export interface EolCounts {
  lf: number;
  crlf: number;
  cr: number;
}

/** A file without any break gets this kind for typed breaks (Windows' default, as VS Code). */
export const DEFAULT_EOL: EolKind = 'crlf';

/** The breaks of `text` as CodeMirror splits it (`\r\n`, `\r` or `\n`). */
export function scanBreaks(text: string): Uint8Array {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13) {
      count++;
      if (text.charCodeAt(i + 1) === 10) i++;
    } else if (c === 10) count++;
  }
  const out = new Uint8Array(count);
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) {
        out[n++] = CRLF;
        i++;
      } else out[n++] = CR;
    } else if (c === 10) out[n++] = LF;
  }
  return out;
}

export function countBreaks(breaks: Uint8Array): EolCounts {
  const counts: EolCounts = { lf: 0, crlf: 0, cr: 0 };
  for (const b of breaks) {
    if (b === LF) counts.lf++;
    else if (b === CRLF) counts.crlf++;
    else if (b === CR) counts.cr++;
  }
  return counts;
}

/** The majority kind, ties going to CRLF, then LF (as the core's `line_endings`). */
export function majority(counts: EolCounts, none: EolKind = DEFAULT_EOL): EolKind {
  if (counts.lf === 0 && counts.crlf === 0 && counts.cr === 0) return none;
  if (counts.crlf >= counts.lf && counts.crlf >= counts.cr) return 'crlf';
  return counts.lf >= counts.cr ? 'lf' : 'cr';
}

/** The map of a file's text as read. */
export function eolMapOf(text: string, none: EolKind = DEFAULT_EOL): EolMap {
  const breaks = scanBreaks(text);
  return { breaks, fallback: majority(countBreaks(breaks), none) };
}

/** Replaces the whole map (a reload from disk: rebuilt from the new bytes). */
export const setEols = StateEffect.define<EolMap>();

interface Restore {
  /** The end of the line the break follows, in the document the carrying transaction makes. */
  pos: number;
  code: number;
}

/** The kinds of breaks an undo or redo puts back (see the header). */
const restoreEols = StateEffect.define<readonly Restore[]>({
  map: (value, mapping) => value.map((r) => ({ pos: mapping.mapPos(r.pos, -1), code: r.code })),
});

interface Splice {
  /** Where in the old map the change acts. */
  index: number;
  /** Old breaks removed from `index` on. */
  remove: number;
  /** New breaks put at `index`. */
  insert: Uint8Array;
}

/**
 * How one transaction's changes act on the map. Each change replaces the breaks between the
 * line it starts in and the line it ends in, keeping the break after its last line for the
 * text that follows the change. A change that starts at the end of a non-empty line and
 * ends at the end of a line with a break keeps the first line's break instead, so typing
 * Enter at a line's end, or deleting whole lines after it, leaves that line's bytes alone.
 */
function plan(
  map: EolMap,
  oldDoc: Text,
  newDoc: Text,
  changes: ChangeSet,
  restored: ReadonlyMap<number, number>,
): Splice[] {
  const out: Splice[] = [];
  const fallback = CODES[map.fallback];
  changes.iterChanges((fromA, toA, fromB, _toB, inserted) => {
    const lineA = oldDoc.lineAt(fromA);
    const lineEnd = toA === fromA ? lineA : oldDoc.lineAt(toA);
    const remove = lineEnd.number - lineA.number;
    const count = inserted.lines - 1;
    if (remove === 0 && count === 0) return;
    const shifted =
      fromA === lineA.to && lineA.length > 0 && toA === lineEnd.to && lineEnd.number <= map.breaks.length;
    const index = lineA.number - 1 + (shifted ? 1 : 0);
    const insert = new Uint8Array(count);
    if (count > 0) {
      const lineB = newDoc.lineAt(fromB).number + (shifted ? 1 : 0);
      for (let t = 0; t < count; t++) {
        insert[t] = restored.get(newDoc.line(lineB + t).to) ?? fallback;
      }
    }
    out.push({ index, remove, insert });
  });
  return out;
}

function apply(map: EolMap, splices: readonly Splice[]): EolMap {
  if (splices.length === 0) return map;
  let delta = 0;
  for (const s of splices) delta += s.insert.length - s.remove;
  const next = new Uint8Array(map.breaks.length + delta);
  let read = 0;
  let write = 0;
  for (const s of splices) {
    next.set(map.breaks.subarray(read, s.index), write);
    write += s.index - read;
    next.set(s.insert, write);
    write += s.insert.length;
    read = s.index + s.remove;
  }
  next.set(map.breaks.subarray(read), write);
  return { breaks: next, fallback: map.fallback };
}

/** The map after `tr` (exported for the tests). */
export function mapThrough(map: EolMap, tr: Transaction): EolMap {
  const restored = new Map<number, number>();
  for (const e of tr.effects) if (e.is(restoreEols)) for (const r of e.value) restored.set(r.pos, r.code);
  return apply(map, plan(map, tr.startState.doc, tr.newDoc, tr.changes, restored));
}

export const eolField = StateField.define<EolMap>({
  create: (state) => ({
    breaks: new Uint8Array(state.doc.lines - 1).fill(CODES[DEFAULT_EOL]),
    fallback: DEFAULT_EOL,
  }),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setEols)) return e.value;
    return tr.docChanged ? mapThrough(value, tr) : value;
  },
});

/** The kinds a transaction removes, for its inverse in the history. */
const keepRemoved = invertedEffects.of((tr) => {
  if (!tr.docChanged) return [];
  const map = tr.startState.field(eolField, false);
  if (!map) return [];
  const doc = tr.startState.doc;
  const removed: Restore[] = [];
  for (const s of plan(map, doc, tr.newDoc, tr.changes, new Map())) {
    for (let t = 0; t < s.remove; t++) {
      const code = map.breaks[s.index + t];
      if (code) removed.push({ pos: doc.line(s.index + t + 1).to, code });
    }
  }
  return removed.length ? [restoreEols.of(removed)] : [];
});

/**
 * A transaction that removes breaks is an undo step of its own: the history would otherwise
 * join it with typing around it and map the kept kinds' positions through that typing,
 * where a line end cannot tell text typed before its break from a new line after it.
 */
const isolateJoins = EditorState.transactionExtender.of((tr) => {
  if (!tr.docChanged || tr.annotation(Transaction.addToHistory) === false) return null;
  let joins = false;
  tr.changes.iterChanges((fromA, toA) => {
    if (
      !joins &&
      toA > fromA &&
      tr.startState.doc.lineAt(fromA).number !== tr.startState.doc.lineAt(toA).number
    )
      joins = true;
  });
  return joins ? { annotations: isolateHistory.of('full') } : null;
});

/** The field with its history support, starting from `map` (the file as read). */
export function eolExtension(map: EolMap): Extension {
  return [eolField.init(() => map), keepRemoved, isolateJoins];
}

/** The text to save: each line with its own break (the core writes it unchanged). */
export function serialize(state: EditorState): string {
  const map = state.field(eolField);
  const doc = state.doc;
  const parts: string[] = [];
  let i = 0;
  for (const iter = doc.iterLines(); !iter.next().done;) {
    parts.push(iter.value);
    if (i < map.breaks.length) parts.push(BYTES[map.breaks[i] ?? CODES[map.fallback]] ?? '\n');
    i++;
  }
  return parts.join('');
}

export function sameBreaks(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** What the footer shows: one kind, or "Mixed" with the counts. */
export interface EolSummary {
  kind: EolKind | 'mixed';
  counts: EolCounts;
  fallback: EolKind;
}

export function summarize(map: EolMap): EolSummary {
  const counts = countBreaks(map.breaks);
  const used = (['crlf', 'lf', 'cr'] as const).filter((k) => counts[k] > 0);
  return { kind: used.length > 1 ? 'mixed' : (used[0] ?? map.fallback), counts, fallback: map.fallback };
}

export const eolLabel = (kind: EolKind): string => kind.toUpperCase();

/** "Mixed: CRLF 120, LF 3", or the one kind. */
export function summaryLabel(summary: EolSummary, mixedWord = 'Mixed'): string {
  if (summary.kind !== 'mixed') return eolLabel(summary.kind);
  const parts = (['crlf', 'lf', 'cr'] as const)
    .filter((k) => summary.counts[k] > 0)
    .map((k) => `${eolLabel(k)} ${summary.counts[k]}`);
  return `${mixedWord}: ${parts.join(', ')}`;
}

/** The kind of code `code` (tests). */
export const kindOf = (code: number): EolKind | null => KINDS[code] ?? null;
