import { history, redo, undo } from '@codemirror/commands';
import { EditorSelection, EditorState, Transaction, type TransactionSpec } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import {
  convertEols,
  countBreaks,
  eolExtension,
  eolField,
  eolMapOf,
  majority,
  scanBreaks,
  serialize,
  setEols,
  summarize,
} from './eol';

/** A state over `text` with the EOL map and the history, as the editor builds it. */
function open(text: string): EditorState {
  return EditorState.create({ doc: text, extensions: [history(), eolExtension(eolMapOf(text))] });
}

function run(state: EditorState, spec: TransactionSpec): EditorState {
  return state.update({ userEvent: 'input', ...spec }).state;
}

function undone(state: EditorState): EditorState {
  let next = state;
  undo({ state, dispatch: (tr) => (next = tr.state) });
  return next;
}

function redone(state: EditorState): EditorState {
  let next = state;
  redo({ state, dispatch: (tr) => (next = tr.state) });
  return next;
}

/** A file mixing all three kinds: CRLF lines, an LF line, a CR line, a final CRLF. */
const MIXED = 'one\r\ntwo\r\nthree\nfour\rfive\r\nsix\r\n';

describe('the EOL map (W3-14 line endings)', () => {
  it('scans breaks the way CodeMirror splits lines', () => {
    expect(Array.from(scanBreaks('a\r\nb\nc\rd'))).toEqual([2, 1, 3]);
    expect(Array.from(scanBreaks('\r\r\n\n'))).toEqual([3, 2, 1]);
    expect(scanBreaks('no breaks').length).toBe(0);
    const state = open(MIXED);
    expect(state.field(eolField).breaks.length).toBe(state.doc.lines - 1);
  });

  it('picks the majority as the typed kind, CRLF on ties and in files without breaks', () => {
    expect(majority(countBreaks(scanBreaks(MIXED)))).toBe('crlf');
    expect(majority(countBreaks(scanBreaks('a\nb\nc\r\n')))).toBe('lf');
    expect(majority(countBreaks(scanBreaks('a\nb\r\n')))).toBe('crlf');
    expect(majority(countBreaks(scanBreaks('a\rb\rc\n')))).toBe('cr');
    expect(eolMapOf('one line').fallback).toBe('crlf');
  });

  it('saves an untouched file byte for byte, the final newline included', () => {
    for (const text of [MIXED, 'a\nb', 'a\r\nb\r\n', 'x\ry\r', '', '\n', '\r\n\r\n', 'no final']) {
      expect(serialize(open(text))).toBe(text);
    }
  });

  it('changes only the edited line when one line changes', () => {
    let state = open(MIXED);
    const four = state.doc.line(4);
    state = run(state, { changes: { from: four.from, to: four.to, insert: 'FOUR!' } });
    expect(serialize(state)).toBe('one\r\ntwo\r\nthree\nFOUR!\rfive\r\nsix\r\n');
  });

  it('gives typed and pasted breaks the majority kind and keeps the line’s own', () => {
    let state = open(MIXED);
    // Enter at the end of "three" (an LF line): "three" keeps its LF, the new line gets CRLF.
    state = run(state, { changes: { from: state.doc.line(3).to, insert: '\n' } });
    expect(serialize(state)).toBe('one\r\ntwo\r\nthree\n\r\nfour\rfive\r\nsix\r\n');
    // A multi-line paste in the middle of "four" (a CR line): the tail keeps the CR.
    state = open(MIXED);
    const four = state.doc.line(4);
    state = run(state, { changes: { from: four.from + 2, insert: 'A\r\nB\nC' } });
    expect(serialize(state)).toBe('one\r\ntwo\r\nthree\nfoA\r\nB\r\nCur\rfive\r\nsix\r\n');
    // Enter at the start of a line: the new empty line gets CRLF, the line keeps its break.
    state = open(MIXED);
    state = run(state, { changes: { from: state.doc.line(5).from, insert: '\n' } });
    expect(serialize(state)).toBe('one\r\ntwo\r\nthree\nfour\r\r\nfive\r\nsix\r\n');
  });

  it('drops the breaks a deletion across lines removes, keeping the right ones', () => {
    // Middle of "two" to the middle of "four": the merged line keeps four's CR.
    let state = open(MIXED);
    state = run(state, { changes: { from: state.doc.line(2).from + 1, to: state.doc.line(4).from + 2 } });
    expect(serialize(state)).toBe('one\r\ntur\rfive\r\nsix\r\n');
    // Whole lines after "two" ("three" and "four", from the end of "two"): two keeps CRLF.
    state = open(MIXED);
    state = run(state, { changes: { from: state.doc.line(2).to, to: state.doc.line(4).to } });
    expect(serialize(state)).toBe('one\r\ntwo\r\nfive\r\nsix\r\n');
    // Whole lines from their starts ("three\nfour\r"): the rest is untouched.
    state = open(MIXED);
    state = run(state, { changes: { from: state.doc.line(3).from, to: state.doc.line(5).from } });
    expect(serialize(state)).toBe('one\r\ntwo\r\nfive\r\nsix\r\n');
    // Joining the last line of a file without a final newline.
    state = open('a\rb');
    state = run(state, { changes: { from: 1, to: 2 } });
    expect(serialize(state)).toBe('ab');
  });

  it('restores the exact kinds on undo and again on redo', () => {
    const start = open(MIXED);
    const cases: TransactionSpec[] = [
      // Delete across breaks (middle of "two" to the middle of "five").
      { changes: { from: start.doc.line(2).from + 1, to: start.doc.line(5).from + 2 } },
      // Delete whole lines after the end of a line.
      { changes: { from: start.doc.line(2).to, to: start.doc.line(4).to } },
      // Delete whole lines from their starts.
      { changes: { from: start.doc.line(3).from, to: start.doc.line(5).from } },
      // A multi-line paste over a multi-line selection.
      { changes: { from: start.doc.line(3).from + 1, to: start.doc.line(5).from + 1, insert: 'P\nQ\nR\nS' } },
      // Several cursors at once, each deleting a line's break.
      {
        changes: [
          { from: start.doc.line(1).to, to: start.doc.line(2).from },
          { from: start.doc.line(4).to, to: start.doc.line(5).from },
        ],
      },
    ];
    for (const spec of cases) {
      const edited = run(start, spec);
      const back = undone(edited);
      expect(serialize(back)).toBe(MIXED);
      expect(Array.from(back.field(eolField).breaks)).toEqual(Array.from(start.field(eolField).breaks));
      const again = redone(back);
      expect(serialize(again)).toBe(serialize(edited));
      expect(serialize(undone(again))).toBe(MIXED);
    }
  });

  it('keeps kinds through a run of typed edits joined into one undo step', () => {
    let state = open(MIXED);
    // Delete "\nthree\nfour" one character at a time from the end of "two": each break goes
    // as its own character, so the joined line ends with four's CR.
    const at = state.doc.line(2).to;
    const length = state.doc.line(4).to - at;
    for (let i = 0; i < length; i++) {
      state = state.update({ changes: { from: at, to: at + 1 }, userEvent: 'delete.forward' }).state;
    }
    expect(serialize(state)).toBe('one\r\ntwo\rfive\r\nsix\r\n');
    while (serialize(state) !== MIXED) {
      const before = serialize(state);
      state = undone(state);
      if (serialize(state) === before) break;
    }
    expect(serialize(state)).toBe(MIXED);
  });

  it('takes a reloaded file’s breaks from its bytes', () => {
    let state = open(MIXED);
    const fresh = 'one\nTWO\rthree\r\n';
    const map = eolMapOf(fresh);
    state = state.update({
      changes: { from: 0, to: state.doc.length, insert: fresh },
      effects: setEols.of(map),
      selection: EditorSelection.cursor(0),
    }).state;
    expect(serialize(state)).toBe(fresh);
  });

  it('says which kind a file has, or that it has several', () => {
    expect(summarize(eolMapOf(MIXED))).toBe('mixed');
    expect(summarize(eolMapOf('a\nb\n'))).toBe('lf');
    expect(summarize(eolMapOf('a'))).toBe('crlf');
  });

  it('converts every break as one edit that undo takes back', () => {
    const mixed = open(MIXED);
    const lf = mixed.update(convertEols(mixed, 'lf')).state;
    expect(serialize(lf)).toBe(MIXED.replace(/\r\n?/gu, '\n'));
    expect(summarize(lf.field(eolField))).toBe('lf');
    // What is typed from then on has the new kind.
    const typed = run(lf, { changes: { from: lf.doc.length, insert: '\nx' } });
    expect(serialize(typed).endsWith('\nx')).toBe(true);
    expect(serialize(undone(undone(typed)))).toBe(MIXED);
    expect(serialize(redone(undone(lf)))).toBe(serialize(lf));
  });

  it('leaves out an undo that brings the breaks of another text', () => {
    const state = open('a\nb\nc');
    const crlf = state.update(convertEols(state, 'crlf')).state;
    const reloaded = crlf.update({
      changes: { from: 0, to: crlf.doc.length, insert: 'one\ntwo' },
      effects: setEols.of(eolMapOf('one\r\ntwo')),
      annotations: Transaction.addToHistory.of(false),
    }).state;
    expect(serialize(undone(reloaded))).toBe('one\r\ntwo');
  });
});
