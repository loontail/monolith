// Find and replace in the editor (files-editor.md 2.8): matches, counting, the moves, replacing.

import { history, undo } from '@codemirror/commands';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  closeFind,
  COUNT_CAP,
  countMatches,
  find,
  findField,
  findFrom,
  matches,
  openFind,
  queryOf,
  replaceAll,
  replaceOne,
  setFind,
  step,
  toggleScope,
} from './find';
import { type FindText, findWords } from './findWords.svelte';

const WORDS: FindText = {
  text: '',
  replace: '',
  caseSensitive: false,
  wholeWord: false,
  regexp: false,
  preserveCase: false,
};
let view: EditorView;

function open(doc: string, words: Partial<FindText> = {}): void {
  Object.assign(findWords, WORDS, words);
  view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: [history(), find(), EditorState.allowMultipleSelections.of(true)],
    }),
    parent: document.body,
  });
  if (words.text !== undefined) openFind(view, false);
}

const selected = () => {
  const { from, to } = view.state.selection.main;
  return [from, to, view.state.sliceDoc(from, to)];
};
const select = (from: number, to = from) => view.dispatch({ selection: EditorSelection.single(from, to) });
const value = () => view.state.field(findField);
const text = () => view.state.doc.toString();

function count(): { at: number; total: number; more: boolean } {
  let out = { at: -1, total: -1, more: false };
  countMatches(view.state, (at, total, more) => (out = { at, total, more }), Number.POSITIVE_INFINITY);
  return out;
}
const found = (doc: string, words: Partial<FindText>) => {
  const state = EditorState.create({ doc });
  return [...matches(state, queryOf({ ...WORDS, ...words }), 0, state.doc.length)].map((m) =>
    state.sliceDoc(m.from, m.to),
  );
};

beforeEach(() => void Object.assign(findWords, WORDS));
afterEach(() => view?.destroy());

describe('what is found', () => {
  it('is the text as typed, whatever its case, unless it is asked for', () => {
    expect(found('Size size SIZE', { text: 'size' })).toEqual(['Size', 'size', 'SIZE']);
    expect(found('Size size SIZE', { text: 'size', caseSensitive: true })).toEqual(['size']);
    // Signs of an expression, and a backslash, are themselves.
    expect(found('a.b aXb a\\n', { text: 'a.b' })).toEqual(['a.b']);
    expect(found('a\\n\na', { text: 'a\\n' })).toEqual(['a\\n']);
  });

  it('is a whole word, or an expression', () => {
    expect(found('size resize size_for', { text: 'size', wholeWord: true })).toEqual(['size']);
    expect(found('cols: u16, rows: u16', { text: '\\w+: u\\d+', regexp: true })).toEqual([
      'cols: u16',
      'rows: u16',
    ]);
    // An expression that matches nothing at all is not a match; one that cannot be read finds none.
    expect(found('abc', { text: 'x*', regexp: true })).toEqual([]);
    expect(found('abc', { text: '(', regexp: true })).toEqual([]);
  });
});

describe('the bar', () => {
  it('opens with what is selected in a line, and gives the caret back', () => {
    open('let cols = 1;\nlet rows = 2;\n');
    select(4, 8);
    openFind(view, false);
    expect(findWords.text).toBe('cols');
    expect(value()).toMatchObject({ open: true, replace: false, asked: 1, scope: null });
    // Lines are not what is looked for.
    select(0, 20);
    openFind(view, true);
    expect(findWords.text).toBe('cols');
    expect(value()).toMatchObject({ replace: true, asked: 2 });
    // Asked for again, the row that replaces stays.
    openFind(view, false);
    expect(value().replace).toBe(true);
    expect(closeFind(view)).toBe(true);
    expect(value()).toMatchObject({ open: false, replace: false });
    expect(closeFind(view)).toBe(false);
  });

  it('escapes what is selected when it looks for an expression', () => {
    open('a (b)', { regexp: true });
    select(2, 5);
    openFind(view, false);
    expect(findWords.text).toBe('\\(b\\)');
    expect(findFrom(view, 0)).toBe(true);
    expect(selected()).toEqual([2, 5, '(b)']);
  });

  it('goes to the next and the previous match, around the ends', () => {
    open('a b a b a', { text: 'a' });
    step(view, 1);
    expect(selected()).toEqual([0, 1, 'a']);
    step(view, 1);
    step(view, 1);
    expect(selected()).toEqual([8, 9, 'a']);
    step(view, 1);
    expect(selected()).toEqual([0, 1, 'a']);
    step(view, -1);
    expect(selected()).toEqual([8, 9, 'a']);
    step(view, -1);
    expect(selected()).toEqual([4, 5, 'a']);
    view.dispatch({ effects: setFind.of({ query: queryOf({ ...WORDS, text: 'zz' }) }) });
    expect([step(view, 1), step(view, -1)]).toEqual([false, false]);
    expect(selected()).toEqual([4, 5, 'a']);
  });

  it('finds the previous match far back in a long text', () => {
    open(`needle ${'x'.repeat(70_000)} end`, { text: 'needle' });
    select(view.state.doc.length);
    step(view, -1);
    expect(selected()).toEqual([0, 6, 'needle']);
  });
});

describe('counting', () => {
  it('says where the selected match is among them', () => {
    open('a b a b a', { text: 'a' });
    expect(count()).toEqual({ at: 0, total: 3, more: false });
    step(view, 1);
    step(view, 1);
    expect(count()).toEqual({ at: 2, total: 3, more: false });
    view.dispatch({ effects: setFind.of({ query: queryOf({ ...WORDS, text: 'zz' }) }) });
    expect(count()).toEqual({ at: 0, total: 0, more: false });
  });

  it('stops at 10,000', () => {
    open('a\n'.repeat(COUNT_CAP + 5), { text: 'a' });
    expect(count()).toEqual({ at: 0, total: COUNT_CAP, more: true });
  });

  it('works in slices and can be stopped', () => {
    vi.useFakeTimers();
    try {
      open('a\n'.repeat(2000), { text: 'a' });
      const said = vi.fn();
      const stop = countMatches(view.state, said, -1);
      expect(said).not.toHaveBeenCalled();
      vi.runAllTimers();
      expect(said).toHaveBeenCalledWith(0, 2000, false);
      said.mockClear();
      countMatches(view.state, said, -1)();
      vi.runAllTimers();
      expect(said).not.toHaveBeenCalled();
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('replacing', () => {
  it('replaces the selected match and goes on; without one it only goes there', () => {
    open('a b a', { text: 'a' });
    replaceOne(view, { ...WORDS, text: 'a', replace: 'xx' });
    expect([text(), ...selected()]).toEqual(['a b a', 0, 1, 'a']);
    replaceOne(view, { ...WORDS, text: 'a', replace: 'xx' });
    expect([text(), ...selected()]).toEqual(['xx b a', 5, 6, 'a']);
  });

  it('replaces all as one edit that undo takes back', () => {
    open('a b a b a', { text: 'a' });
    expect(replaceAll(view, { ...WORDS, text: 'a', replace: '' })).toBe(3);
    expect(text()).toBe(' b  b ');
    undo(view);
    expect(text()).toBe('a b a b a');
  });

  it('reads groups and breaks of an expression, and only of one', () => {
    open('cols: u16', { text: '(\\w+): (u\\d+)', regexp: true });
    const words = { ...findWords, text: findWords.text, regexp: true };
    replaceAll(view, { ...WORDS, ...words, replace: '$2 $1 $& $$ $9\\n' });
    expect(text()).toBe('u16 cols cols: u16 $ $9\n');
    view.destroy();
    open('a', { text: 'a' });
    replaceAll(view, { ...WORDS, text: 'a', replace: '$1\\n' });
    expect(text()).toBe('$1\\n');
  });

  it('keeps the case of what was there', () => {
    open('session Session SESSION', { text: 'session' });
    replaceAll(view, { ...WORDS, text: 'session', replace: 'chat', preserveCase: true });
    expect(text()).toBe('chat Chat CHAT');
  });

  it('writes nothing in a read-only text', () => {
    open('', {});
    view.destroy();
    view = new EditorView({
      state: EditorState.create({ doc: 'a a', extensions: [find(), EditorState.readOnly.of(true)] }),
    });
    findWords.text = 'a';
    openFind(view, true);
    step(view, 1);
    replaceOne(view, { ...WORDS, text: 'a', replace: 'b' });
    expect(replaceAll(view, { ...WORDS, text: 'a', replace: 'b' })).toBe(0);
    expect(text()).toBe('a a');
  });
});

describe('only in the selection', () => {
  it('looks, counts and replaces there, also while its text changes', () => {
    open('a a | a a | a a', { text: 'a' });
    select(6, 9);
    expect(toggleScope(view)).toBe(true);
    expect(value().scope).toEqual([{ from: 6, to: 9 }]);
    expect(count().total).toBe(2);
    expect(replaceAll(view, { ...WORDS, text: 'a', replace: 'long' })).toBe(2);
    expect(text()).toBe('a a | long long | a a');
    expect(value().scope).toEqual([{ from: 6, to: 15 }]);
    // An edit before it moves it, and a second press ends it.
    view.dispatch({ changes: { from: 0, insert: '>>' } });
    expect(value().scope).toEqual([{ from: 8, to: 17 }]);
    toggleScope(view);
    expect(value().scope).toBeNull();
    expect(count().total).toBe(4);
  });

  it('is the whole text while nothing is selected', () => {
    open('a a', { text: 'a' });
    toggleScope(view);
    expect(value().scope).toBeNull();
    closeFind(view);
    expect(toggleScope(view)).toBe(false);
  });
});
