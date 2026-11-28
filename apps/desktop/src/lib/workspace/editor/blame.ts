// Blame in the editor: a gutter left of the numbers with who wrote each line, the author's first
// word and the age on the first line of each run of one commit. Each mark sits at the start of its
// line and follows the edits; a line whose text is no longer what git blamed says nothing, as one
// that is not committed. Its card and the way to the commit are the host's
// (components/file/FileBlame.svelte): the pointer over a mark, a click on one, and the keys' way
// (the text's menu asks for the commit of the caret's line) are told to it.

import {
  Compartment,
  Facet,
  Prec,
  type Range,
  RangeSet,
  RangeValue,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
} from '@codemirror/state';
import { EditorView, gutter, GutterMarker } from '@codemirror/view';
import type { BlameCommit } from '$lib/git/api';
import { whoOf } from '$lib/git/blame';
import { EDGE_PX } from './theme';

/** Blame's extensions, in a compartment of the registry (setup.ts): empty while the tab is in Edit. */
export const blameSlot = new Compartment();

/** What the host does with the pointer at a line's mark, with a click on one, and with the keys. */
export interface BlameHooks {
  enter(commit: BlameCommit, at: HTMLElement): void;
  leave(): void;
  open(commit: BlameCommit, at: HTMLElement): void;
  /** The commit's card, hanging at `at`, with the focus in it. */
  show(commit: BlameCommit, at: HTMLElement): void;
}

/** The hooks of the gutter the text has, for what the keys ask of it. */
const hooksOf = Facet.define<BlameHooks, BlameHooks | null>({ combine: (all) => all[0] ?? null });

/** A line of the text git blamed, at its line in the editor's text (1-based). */
export interface BlamedLine {
  line: number;
  commit: BlameCommit;
  /** The line's text when git blamed it. */
  text: string;
}

/** Who wrote a line, at its start. */
class LineMark extends RangeValue {
  constructor(
    readonly commit: BlameCommit,
    readonly text: string,
  ) {
    super();
  }

  override eq(other: RangeValue): boolean {
    return other instanceof LineMark && other.commit.id === this.commit.id && other.text === this.text;
  }
}
LineMark.prototype.point = true;
// A line break typed at a line's start leaves the mark with the line's text.
LineMark.prototype.startSide = 1;
LineMark.prototype.endSide = 1;

interface Blamed {
  marks: RangeSet<LineMark>;
  /** What the ages are counted to. */
  now: number;
  /** The longest "who", which the gutter is as wide as. */
  widest: string;
}

const NONE: Blamed = { marks: RangeSet.empty, now: 0, widest: '' };

const setLines = StateEffect.define<{ lines: readonly BlamedLine[]; now: number }>();
const setNow = StateEffect.define<number>();

function widestOf(marks: RangeSet<LineMark>, now: number): string {
  let widest = '';
  const seen = new Set<string>();
  for (let it = marks.iter(); it.value; it.next()) {
    if (seen.has(it.value.commit.id)) continue;
    seen.add(it.value.commit.id);
    const who = whoOf(it.value.commit, now);
    if (who.length > widest.length) widest = who;
  }
  return widest;
}

const blamed = StateField.define<Blamed>({
  create: () => NONE,
  update(value, tr) {
    let next = tr.docChanged ? { ...value, marks: value.marks.map(tr.changes) } : value;
    for (const e of tr.effects) {
      if (e.is(setLines)) {
        const doc = tr.state.doc;
        const ranges: Range<LineMark>[] = [];
        for (const l of e.value.lines)
          if (l.line >= 1 && l.line <= doc.lines)
            ranges.push(new LineMark(l.commit, l.text).range(doc.line(l.line).from));
        const marks = RangeSet.of(ranges, true);
        next = { marks, now: e.value.now, widest: widestOf(marks, e.value.now) };
      } else if (e.is(setNow) && e.value !== next.now)
        next = { ...next, now: e.value, widest: widestOf(next.marks, e.value) };
    }
    return next;
  },
});

/** The commit of the line that starts at `from`, while its text is what git blamed. */
function commitAt(state: EditorState, value: Blamed, from: number): BlameCommit | null {
  const line = state.doc.lineAt(from);
  let found = null as BlameCommit | null;
  value.marks.between(line.from, line.to, (_from, _to, mark) => {
    if (mark.text !== line.text) return;
    found = mark.commit;
    return false;
  });
  return found;
}

/** A line's mark: "who" on the first line of a run, an empty one under it. */
class Who extends GutterMarker {
  constructor(
    readonly commit: BlameCommit | null,
    readonly label: string,
    readonly hooks: BlameHooks | null,
  ) {
    super();
  }

  override eq(other: GutterMarker): boolean {
    return other instanceof Who && other.commit?.id === this.commit?.id && other.label === this.label;
  }

  override toDOM(): Node {
    const el = document.createElement('span');
    el.className = 'cm-blameWho';
    el.textContent = this.label;
    const { commit, hooks } = this;
    if (commit && hooks) {
      el.dataset.gitBlameWho = commit.id;
      el.addEventListener('pointerenter', () => hooks.enter(commit, el));
      el.addEventListener('pointerleave', () => hooks.leave());
      el.addEventListener('mousedown', (event) => event.preventDefault());
      el.addEventListener('click', () => hooks.open(commit, el));
    }
    return el;
  }
}

const theme = EditorView.theme({
  // Left of everything, with the edge (where lint marks stand) between it and the numbers.
  '.cm-blameGutter': {
    order: '-2',
    marginRight: `${EDGE_PX}px`,
    fontFamily: 'var(--font-sans)',
    fontSize: 'var(--fs-label)',
  },
  '.cm-blameGutter .cm-gutterElement': { padding: '0', whiteSpace: 'nowrap' },
  '.cm-blameWho': { display: 'block', height: '100%', color: 'var(--fg-faint)', cursor: 'pointer' },
  '.cm-blameWho:hover': { color: 'var(--fg)' },
});

/** The gutter, with what the host does with its marks. */
export function blameGutter(hooks: BlameHooks): Extension {
  return [
    blamed,
    hooksOf.of(hooks),
    theme,
    Prec.highest(
      gutter({
        class: 'cm-blameGutter',
        lineMarker(view, line) {
          const value = view.state.field(blamed, false);
          if (!value) return null;
          const commit = commitAt(view.state, value, line.from);
          if (!commit) return null;
          const above = line.from > 0 ? commitAt(view.state, value, line.from - 1) : null;
          return new Who(commit, above?.id === commit.id ? '' : whoOf(commit, value.now), hooks);
        },
        lineMarkerChange: (u) => u.startState.field(blamed, false) !== u.state.field(blamed, false),
        initialSpacer: (view) => new Who(null, view.state.field(blamed, false)?.widest ?? '', null),
        updateSpacer: (spacer, u) => {
          const widest = u.state.field(blamed, false)?.widest ?? '';
          return spacer instanceof Who && spacer.label === widest ? spacer : new Who(null, widest, null);
        },
      }),
    ),
  ];
}

/** Lays git's blame on the text: each line at its place now. */
export const blameLines = (lines: readonly BlamedLine[], now: number) => setLines.of({ lines, now });

/** The ages count to this. */
export const blameNow = (now: number) => setNow.of(now);

/** The commit of the caret's line, where Blame tells one; null in Edit and on a line it does not. */
export function caretCommit(state: EditorState): BlameCommit | null {
  const value = state.field(blamed, false);
  if (!value || !state.facet(hooksOf)) return null;
  return commitAt(state, value, state.selection.main.head);
}

/** The card of the caret's line's commit, with the focus in it: what a mark offers, by the keys. */
export function showCaretCommit(view: EditorView): boolean {
  const hooks = view.state.facet(hooksOf);
  const commit = caretCommit(view.state);
  if (!hooks || !commit) return false;
  const { node } = view.domAtPos(view.state.doc.lineAt(view.state.selection.main.head).from);
  const line = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('.cm-line');
  hooks.show(commit, line ?? view.contentDOM);
  return true;
}
