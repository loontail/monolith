// Find and replace in the editor (files-editor.md 2.8), over `@codemirror/search`'s query. The bar is
// Svelte's (components/file/FindBar.svelte) and floats over the text; this is what it drives: the state
// (open, the query, the selection it is kept in), the highlighted matches, the moves and the
// replacements. The words are shared by the window's editors (findWords.svelte.ts).

import { SearchQuery } from '@codemirror/search';
import {
  EditorSelection,
  type EditorState,
  type Extension,
  Prec,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from '@codemirror/state';
import {
  type Command,
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import { preserveCase } from '../preserveCase';
import { findWords, type FindText } from './findWords.svelte';

export interface Span {
  from: number;
  to: number;
}

export interface FindValue {
  readonly open: boolean;
  /** The row that replaces shows. */
  readonly replace: boolean;
  /** Counts up whenever the bar was asked for: its field takes the focus. */
  readonly asked: number;
  readonly query: SearchQuery;
  /** Only in these places; null: in the whole text. */
  readonly scope: readonly Span[] | null;
}

/** Counting stops here ("10,000+"). */
export const COUNT_CAP = 10_000;
/** A selection over more lines, or longer, is not what is looked for. */
const SEED_MAX = 200;
/** Around what is on screen, for matches that begin or end beside it. */
const MARGIN = 250;
/** How much is searched at a time on the way back. */
const CHUNK = 20_000;

export function queryOf(words: FindText): SearchQuery {
  return new SearchQuery({
    search: words.text,
    caseSensitive: words.caseSensitive,
    wholeWord: words.wholeWord,
    regexp: words.regexp,
    // What is typed is what is looked for: "\n" is two letters, and a line break in an expression.
    literal: true,
  });
}

export const setFind = StateEffect.define<Partial<FindValue>>();

export const findField = StateField.define<FindValue>({
  create: () => ({
    open: false,
    replace: false,
    asked: 0,
    query: new SearchQuery({ search: '' }),
    scope: null,
  }),
  update(value, tr) {
    let next = value;
    if (tr.docChanged && value.scope) {
      const scope = value.scope
        .map((r) => ({ from: tr.changes.mapPos(r.from, -1), to: tr.changes.mapPos(r.to, 1) }))
        .filter((r) => r.to > r.from);
      next = { ...next, scope: scope.length > 0 ? scope : null };
    }
    for (const e of tr.effects) if (e.is(setFind)) next = { ...next, ...e.value };
    return next;
  },
});

// ---- Matches ----

interface Found extends Span {
  match?: RegExpExecArray;
}

/** The matches in [from, to), in order; empty ones are left out. */
export function* matches(state: EditorState, query: SearchQuery, from: number, to: number): Generator<Found> {
  if (!query.valid || from >= to) return;
  const cursor = query.getCursor(state, from, to) as Iterator<Found>;
  for (let r = cursor.next(); r.done !== true; r = cursor.next()) {
    const { from: a, to: b, match } = r.value;
    if (b > a) yield { from: a, to: b, match };
  }
}

const regions = (state: EditorState, value: FindValue): readonly Span[] =>
  value.scope ?? [{ from: 0, to: state.doc.length }];

/** Every match, where it is looked for. */
function* all(state: EditorState, value: FindValue): Generator<Found> {
  for (const r of regions(state, value)) yield* matches(state, value.query, r.from, r.to);
}

function firstAfter(state: EditorState, value: FindValue, pos: number): Found | null {
  for (const r of regions(state, value)) {
    if (r.to <= pos) continue;
    for (const m of matches(state, value.query, Math.max(r.from, pos), r.to)) return m;
  }
  return null;
}

function lastBefore(state: EditorState, value: FindValue, pos: number): Found | null {
  for (const r of [...regions(state, value)].reverse()) {
    let end = Math.min(r.to, pos);
    while (end > r.from) {
      const start = Math.max(r.from, end - CHUNK);
      let last: Found | null = null;
      for (const m of matches(state, value.query, start, end)) last = m;
      if (last) return last;
      if (start === r.from) break;
      // A match may lie across the two pieces.
      end = start + Math.min(MARGIN, CHUNK / 2);
    }
  }
  return null;
}

/** The match the main selection is, if it is one. */
function current(state: EditorState, value: FindValue): Found | null {
  const sel = state.selection.main;
  if (sel.empty) return null;
  const found = firstAfter(state, value, sel.from);
  return found && found.from === sel.from && found.to === sel.to ? found : null;
}

function show(view: EditorView, found: Span): void {
  view.dispatch({
    selection: EditorSelection.single(found.from, found.to),
    effects: EditorView.scrollIntoView(found.from, { y: 'nearest', yMargin: 84 }),
    userEvent: 'select.search',
  });
}

/** Selects the first match at or after `pos`, around the end of the text; false: there is none. */
export function findFrom(view: EditorView, pos: number): boolean {
  const value = view.state.field(findField);
  const found = firstAfter(view.state, value, pos) ?? firstAfter(view.state, value, 0);
  if (found) show(view, found);
  return found !== null;
}

/** The next or the previous match, around the ends. */
export function step(view: EditorView, dir: 1 | -1): boolean {
  const { state } = view;
  const value = state.field(findField);
  const sel = state.selection.main;
  if (dir === 1) return findFrom(view, sel.to);
  const found = lastBefore(state, value, sel.from) ?? lastBefore(state, value, state.doc.length);
  if (found) show(view, found);
  return found !== null;
}

/**
 * Counts the matches a slice at a time, so a long text stays usable: `said` hears where the main
 * selection is among them (0: it is none) and how many there are. Returns how to stop.
 */
export function countMatches(
  state: EditorState,
  said: (at: number, total: number, more: boolean) => void,
  sliceMs = 8,
): () => void {
  const value = state.field(findField);
  const sel = state.selection.main;
  const iterator = all(state, value);
  let total = 0;
  let at = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = (): void => {
    const until = performance.now() + sliceMs;
    for (;;) {
      const r = iterator.next();
      if (r.done) return said(at, total, false);
      total++;
      if (r.value.from === sel.from && r.value.to === sel.to) at = total;
      if (total >= COUNT_CAP) return said(at, total, true);
      if (total % 64 === 0 && performance.now() > until) break;
    }
    timer = setTimeout(run, 0);
  };
  run();
  return () => clearTimeout(timer);
}

// ---- Replacing ----

/** What a match becomes: `$1`, `$&` and `\n` mean what they say only in an expression. */
export function replacement(words: FindText, text: string, match: RegExpExecArray | undefined): string {
  let out = words.replace;
  if (words.regexp && match) {
    out = out
      .replace(/\\([nrt\\])/gu, (_, c: string) => ({ n: '\n', r: '\r', t: '\t' })[c] ?? '\\')
      .replace(/\$([$&]|\d{1,2})/gu, (whole, i: string) => {
        if (i === '&') return match[0];
        if (i === '$') return '$';
        for (let n = i.length; n > 0; n--) {
          const group = Number(i.slice(0, n));
          if (group > 0 && group < match.length) return (match[group] ?? '') + i.slice(n);
        }
        return whole;
      });
  }
  return words.preserveCase ? preserveCase(text, out) : out;
}

const change = (state: EditorState, words: FindText, found: Found) => ({
  from: found.from,
  to: found.to,
  insert: state.toText(replacement(words, state.sliceDoc(found.from, found.to), found.match)),
});

/** Replaces the match that is selected and goes to the next one; without one it only goes there. */
export function replaceOne(view: EditorView, words: FindText): void {
  const { state } = view;
  const found = current(state, state.field(findField));
  if (!found || state.readOnly) {
    step(view, 1);
    return;
  }
  const spec = change(state, words, found);
  view.dispatch({
    changes: spec,
    selection: { anchor: found.from + spec.insert.length },
    userEvent: 'input.replace',
  });
  step(view, 1);
}

/** Replaces every match as one undoable edit; how many there were. */
export function replaceAll(view: EditorView, words: FindText): number {
  const { state } = view;
  if (state.readOnly) return 0;
  const changes = [...all(state, state.field(findField))].map((found) => change(state, words, found));
  if (changes.length > 0) view.dispatch({ changes, userEvent: 'input.replace.all' });
  return changes.length;
}

// ---- The bar ----

/** Looks for what is selected, when it is a part of a line. */
function seed(state: EditorState): void {
  const sel = state.selection.main;
  if (sel.empty || sel.to - sel.from > SEED_MAX) return;
  if (state.doc.lineAt(sel.from).number !== state.doc.lineAt(sel.to).number) return;
  const text = state.sliceDoc(sel.from, sel.to);
  findWords.text = findWords.regexp ? text.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&') : text;
}

export function openFind(view: EditorView, replace: boolean): void {
  const value = view.state.field(findField);
  // Asked again with several lines selected, the bar stays with them.
  if (!value.scope || !value.open) seed(view.state);
  view.dispatch({
    effects: setFind.of({
      open: true,
      replace: replace || (value.open && value.replace),
      asked: value.asked + 1,
      query: queryOf(findWords),
    }),
  });
}

/** The caret goes back to where it was; false: the bar is not open. */
export function closeFind(view: EditorView): boolean {
  if (!view.state.field(findField).open) return false;
  view.dispatch({ effects: setFind.of({ open: false, replace: false, scope: null }) });
  view.focus();
  return true;
}

/** Only in what is selected, or in the whole text again. */
export function toggleScope(view: EditorView): boolean {
  const value = view.state.field(findField);
  if (!value.open) return false;
  const selected = view.state.selection.ranges.filter((r) => !r.empty).map(({ from, to }) => ({ from, to }));
  const scope = value.scope || selected.length === 0 ? null : selected;
  view.dispatch({ effects: setFind.of({ scope }) });
  return true;
}

const open =
  (replace: boolean): Command =>
  (view) => {
    openFind(view, replace);
    return true;
  };

/** F3 looks for the words again, with or without the bar. */
const again =
  (dir: 1 | -1): Command =>
  (view) => {
    if (findWords.text === '') openFind(view, false);
    else {
      view.dispatch({ effects: setFind.of({ query: queryOf(findWords) }) });
      step(view, dir);
    }
    return true;
  };

// ---- Highlighting ----

const matchDeco = Decoration.mark({ class: 'cm-searchMatch' });
const currentDeco = Decoration.mark({ class: 'cm-searchMatch cm-searchMatch-selected' });
const scopeDeco = Decoration.mark({ class: 'cm-findScope' });

function highlight(view: EditorView): DecorationSet {
  const { state } = view;
  const value = state.field(findField);
  if (!value.open || !value.query.valid) return Decoration.none;
  const sel = state.selection.main;
  const builder = new RangeSetBuilder<Decoration>();
  let done = 0;
  for (const range of view.visibleRanges) {
    const from = Math.max(done, range.from - MARGIN, 0);
    const to = Math.min(range.to + MARGIN, state.doc.length);
    for (const r of regions(state, value)) {
      const a = Math.max(from, r.from);
      for (const m of matches(state, value.query, a, Math.min(to, r.to))) {
        if (m.from < done) continue;
        builder.add(m.from, m.to, m.from === sel.from && m.to === sel.to ? currentDeco : matchDeco);
        done = m.to;
      }
    }
  }
  return builder.finish();
}

const highlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = highlight(view);
    }

    update(u: ViewUpdate): void {
      const changed = u.state.field(findField) !== u.startState.field(findField);
      if (changed || u.docChanged || u.viewportChanged || u.selectionSet)
        this.decorations = highlight(u.view);
    }
  },
  { decorations: (p) => p.decorations },
);

const scopes = EditorView.decorations.compute([findField], (state) => {
  const { scope, open: shown } = state.field(findField);
  if (!shown || !scope) return Decoration.none;
  return Decoration.set(
    scope.map((r) => scopeDeco.range(r.from, r.to)),
    true,
  );
});

export function find(): Extension {
  return [
    findField,
    scopes,
    Prec.low(highlighter),
    keymap.of([
      { key: 'Mod-f', run: open(false), preventDefault: true },
      { key: 'Mod-h', run: open(true), preventDefault: true },
      { key: 'F3', run: again(1), shift: again(-1), preventDefault: true },
      { key: 'Alt-l', run: toggleScope },
      { key: 'Escape', run: closeFind },
    ]),
  ];
}
