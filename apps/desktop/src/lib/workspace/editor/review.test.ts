// Claude's changes in the editor (W4-03): placed in the buffer's text, moved with the user's
// typing, placed again on a reload; what is drawn. (No DOM here: the buttons are checked live.)

import { EditorState, Transaction } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { editChanges, type ReviewChange } from '../review';
import { drawn, REVIEW_EVENT, type ReviewMark, reviewMarks, setReview, shownChanges } from './review';

const lines = (stem: string) =>
  Array.from({ length: 12 }, (_, i) => `${stem} line ${i + 1}`).join('\n') + '\n';
const edited = lines('a')
  .replace('a line 3\n', 'a line 3 (changed)\n')
  .replace('a line 11\n', 'a line 11\nadded\n');

function changes(): ReviewChange[] {
  const structured = (patch: unknown) =>
    ({ v: 1, kind: 'edit', tool: 'Edit', filePath: 'p', patch: [patch] }) as never;
  return [
    ...editChanges({
      key: 'e1',
      name: 'Edit',
      input: { file_path: 'p' },
      result: {
        structured: structured({
          oldStart: 1,
          oldLines: 6,
          newStart: 1,
          newLines: 6,
          lines: [
            ' a line 1',
            ' a line 2',
            '-a line 3',
            '+a line 3 (changed)',
            ' a line 4',
            ' a line 5',
            ' a line 6',
          ],
        }),
      },
    }),
    ...editChanges({
      key: 'e2',
      name: 'Edit',
      input: { file_path: 'p' },
      result: {
        structured: structured({
          oldStart: 9,
          oldLines: 4,
          newStart: 9,
          newLines: 5,
          lines: [' a line 9', ' a line 10', ' a line 11', '+added', ' a line 12'],
        }),
      },
    }),
  ];
}

const marks = (): ReviewMark[] =>
  changes().map((change) => ({
    change,
    label: 'Edited by Chat',
    keep: 'Keep',
    revert: 'Revert',
    note: null,
    busy: false,
    canRevert: true,
  }));

const fresh = (text = edited) => {
  let state = EditorState.create({ doc: text, extensions: [reviewMarks()] });
  state = state.update({ effects: setReview.of(marks()) }).state;
  return state;
};

describe('Claude’s changes in the editor (W4-03)', () => {
  it('marks the changes that are still in the text', () => {
    expect(shownChanges(fresh())).toEqual(['e1#0', 'e2#0']);
    // The second change is no longer there (reverted, or the user rewrote it).
    expect(shownChanges(fresh(edited.replace('added\n', '')))).toEqual(['e1#0']);
    expect(shownChanges(fresh(lines('a')))).toEqual([]);
  });

  it('follows typing elsewhere, drops a change the user edits, and places them again on a reload', () => {
    let state = fresh();
    // A new line at the top: both marks move down with their text.
    state = state.update({ changes: { from: 0, insert: 'mine\n' } }).state;
    expect(shownChanges(state)).toEqual(['e1#0', 'e2#0']);
    // Typing inside the added line: that change is the user's now.
    const at = state.doc.toString().indexOf('added') + 2;
    state = state.update({ changes: { from: at, insert: 'X' } }).state;
    expect(shownChanges(state)).toEqual(['e1#0']);
    // A reload from the disk places them again in the disk's text.
    state = state.update({
      changes: { from: 0, to: state.doc.length, insert: edited },
      annotations: Transaction.userEvent.of('reload.external'),
    }).state;
    expect(shownChanges(state)).toEqual(['e1#0', 'e2#0']);
    // The tab hands over an empty list once everything is reviewed.
    state = state.update({ effects: setReview.of([]) }).state;
    expect(shownChanges(state)).toEqual([]);
  });

  it('draws the added lines, the removed ones above them and one bar per change', () => {
    expect(drawn(fresh())).toEqual([
      { at: 3, removed: ['a line 3'], bar: 'e1#0', revert: true },
      { at: 3, added: true },
      { at: 12, bar: 'e2#0', revert: true },
      { at: 12, added: true },
    ]);
    // Revert is not offered while the tab has unsaved edits, or while one runs.
    const state = fresh().update({
      effects: setReview.of(marks().map((m, i) => ({ ...m, canRevert: i !== 0, busy: i === 1 }))),
    }).state;
    expect(
      drawn(state)
        .filter((d) => d.bar)
        .map((d) => d.revert),
    ).toEqual([false, false]);
    // Placing the marks changes no text: the buttons only raise `${REVIEW_EVENT}` for the tab.
    expect(state.doc.toString()).toBe(edited);
    expect(REVIEW_EVENT).toBe('dardanus-review');
  });
});
