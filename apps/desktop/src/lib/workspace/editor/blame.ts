// Blame in the editor: a gutter left of the numbers with who wrote each line. Every committed line
// has a bar at the column's end as strong as its change is new among the file's (git/blame.ts
// `heatsOf`); the first line of each run of one commit has the author's picture in its ring, their
// first word and the age, and every other run lies on a band, so two runs are told apart whoever
// wrote them. The column is as wide from the start as with git's answer, so the text never moves
// when it comes; a line git has not told yet is empty, and fills in as it is told. Each mark sits at
// the start of its line and follows the edits; a line whose text is no longer what git blamed says
// nothing, as one that is not committed. Its card, the way to the commit and the author's picture
// are the host's (components/file/FileBlame.svelte): the pointer over a mark, a click on one, and
// the keys' way (the text's menu asks for the commit of the caret's line) are told to it.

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
import { shortAge } from '$lib/age';
import type { BlameCommit } from '$lib/git/api';
import { HEAT_STEPS, heatsOf, nameOf } from '$lib/git/blame';
import { EDGE_PX } from './theme';

/** The column's width, told or not: room for a ring and "Sam 12 min"; a longer name ends in "…". */
export const BLAME_PX = 136;
/** The author's ring on a run's first line. */
export const FACE_PX = 16;
/** The bar at the column's end, and the room between it and the words. */
const BAR_PX = 4;
const BAR_GAP_PX = 6;

/** Blame's extensions, in a compartment of the registry (setup.ts): empty while the tab is in Edit. */
export const blameSlot = new Compartment();

/**
 * What the host does with the pointer at a line's mark, with a click on one, and with the keys, and
 * the author's picture it draws.
 */
export interface BlameHooks {
  enter(commit: BlameCommit, at: HTMLElement): void;
  leave(): void;
  open(commit: BlameCommit, at: HTMLElement): void;
  /** The commit's card, hanging at `at`, with the focus in it. */
  show(commit: BlameCommit, at: HTMLElement): void;
  /** Draws the ring of the commit's author, `FACE_PX` wide, in `at`; what it returns takes it away. */
  face(commit: BlameCommit, at: HTMLElement): () => void;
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
    /** Its run lies on the band: every other run of the text, the first one not. */
    readonly band: boolean,
  ) {
    super();
  }

  override eq(other: RangeValue): boolean {
    return (
      other instanceof LineMark &&
      other.commit.id === this.commit.id &&
      other.text === this.text &&
      other.band === this.band
    );
  }
}
LineMark.prototype.point = true;
// A line break typed at a line's start leaves the mark with the line's text.
LineMark.prototype.startSide = 1;
LineMark.prototype.endSide = 1;

interface Blamed {
  marks: RangeSet<LineMark>;
  /** Each commit's step of the bar, by its id. */
  heats: ReadonlyMap<string, number>;
  /** What the ages are counted to. */
  now: number;
}

const NONE: Blamed = { marks: RangeSet.empty, heats: new Map(), now: 0 };

const setLines = StateEffect.define<{ lines: readonly BlamedLine[]; now: number }>();
const setNow = StateEffect.define<number>();

/**
 * The marks of the lines git told, at their lines of `doc`: a run is the lines of one commit one
 * under another, and each run after the first lies on the band if the one before does not.
 */
function marksOf(doc: EditorState['doc'], told: readonly BlamedLine[]): Range<LineMark>[] {
  const lines = told.filter((l) => l.line >= 1 && l.line <= doc.lines).sort((a, b) => a.line - b.line);
  let band = false;
  return lines.map((l, i) => {
    const above = lines[i - 1];
    if (above && (above.line !== l.line - 1 || above.commit.id !== l.commit.id)) band = !band;
    return new LineMark(l.commit, l.text, band).range(doc.line(l.line).from);
  });
}

const blamed = StateField.define<Blamed>({
  create: () => NONE,
  update(value, tr) {
    let next = tr.docChanged ? { ...value, marks: value.marks.map(tr.changes) } : value;
    for (const e of tr.effects) {
      if (e.is(setLines)) {
        const commits = new Map(e.value.lines.map((l) => [l.commit.id, l.commit]));
        next = {
          marks: RangeSet.of(marksOf(tr.state.doc, e.value.lines), true),
          heats: heatsOf([...commits.values()]),
          now: e.value.now,
        };
      } else if (e.is(setNow) && e.value !== next.now) next = { ...next, now: e.value };
    }
    return next;
  },
});

/** The mark of the line that starts at `from`, while its text is what git blamed. */
function markAt(state: EditorState, value: Blamed, from: number): LineMark | null {
  const line = state.doc.lineAt(from);
  let found = null as LineMark | null;
  value.marks.between(line.from, line.to, (_from, _to, mark) => {
    if (mark.text !== line.text) return;
    found = mark;
    return false;
  });
  return found;
}

/** The commit of the line that starts at `from`, while its text is what git blamed. */
const commitAt = (state: EditorState, value: Blamed, from: number): BlameCommit | null =>
  markAt(state, value, from)?.commit ?? null;

/** The words on the first line of a run: who and how long ago. */
interface Words {
  name: string;
  age: string;
}

/** What takes each drawn mark's picture away, by the mark's element. */
const faces = new WeakMap<Node, () => void>();

/** A line's mark: its bar, and on the first line of a run the author's ring, who and how long ago. */
class Who extends GutterMarker {
  constructor(
    readonly commit: BlameCommit,
    /** The commit's step among the text's (`heatsOf`). */
    readonly heat: number,
    readonly words: Words | null,
    /** Its run lies on the band. */
    readonly band: boolean,
    /** The first line of a run right under another's: under forced colours its bar starts lower. */
    readonly parted: boolean,
    readonly hooks: BlameHooks,
  ) {
    super();
    this.elementClass = band ? 'cm-blameBand' : '';
  }

  override eq(other: GutterMarker): boolean {
    return (
      other instanceof Who &&
      other.commit.id === this.commit.id &&
      other.heat === this.heat &&
      other.band === this.band &&
      other.parted === this.parted &&
      other.words?.name === this.words?.name &&
      other.words?.age === this.words?.age
    );
  }

  override toDOM(): Node {
    const { commit, hooks, words } = this;
    const el = document.createElement('span');
    el.className = 'cm-blameMark';
    el.dataset.gitBlameWho = commit.id;
    el.dataset.heat = String(this.heat);
    if (this.parted) el.dataset.parted = '';
    if (words) {
      const face = document.createElement('span');
      face.className = 'cm-blameFace';
      const name = document.createElement('span');
      name.className = 'cm-blameName';
      name.textContent = words.name;
      const age = document.createElement('span');
      age.className = 'cm-blameAge';
      age.textContent = words.age;
      // A space between two flex items is not drawn; it is there for what reads the text.
      el.append(face, name, ' ', age);
      faces.set(el, hooks.face(commit, face));
    }
    el.append(bar());
    el.addEventListener('pointerenter', () => hooks.enter(commit, el));
    el.addEventListener('pointerleave', () => hooks.leave());
    el.addEventListener('mousedown', (event) => event.preventDefault());
    el.addEventListener('click', () => hooks.open(commit, el));
    return el;
  }

  override destroy(dom: Node): void {
    faces.get(dom)?.();
    faces.delete(dom);
  }
}

function bar(): HTMLElement {
  const el = document.createElement('i');
  el.className = 'cm-blameBar';
  return el;
}

const theme = EditorView.theme({
  // Left of everything, with the edge (where lint marks stand) between it and the numbers. It takes
  // in the edge left of it, so the band goes from the text area's edge to the bar.
  '.cm-blameGutter': {
    order: '-2',
    width: `${EDGE_PX + BLAME_PX}px`,
    marginLeft: `-${EDGE_PX}px`,
    marginRight: `${EDGE_PX}px`,
    fontFamily: 'var(--font-sans)',
    fontSize: 'var(--fs-label)',
  },
  '.cm-blameGutter .cm-gutterElement': { padding: `0 0 0 ${EDGE_PX}px`, whiteSpace: 'nowrap' },
  '.cm-blameGutter .cm-gutterElement.cm-blameBand': { backgroundColor: 'var(--hover)' },
  '.cm-blameMark': {
    position: 'relative',
    display: 'flex',
    gap: '6px',
    height: '100%',
    paddingRight: `${BAR_PX + BAR_GAP_PX}px`,
    overflow: 'hidden',
    cursor: 'pointer',
  },
  // In the middle of the run's first line, whatever its height.
  '.cm-blameFace': {
    display: 'flex',
    flexShrink: '0',
    marginTop: `calc((var(--lh-code) - ${FACE_PX}px) / 2)`,
    height: `${FACE_PX}px`,
  },
  '.cm-blameName': { minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', color: 'var(--fg-muted)' },
  '.cm-blameAge': { flexShrink: '0', color: 'var(--fg-faint)' },
  '.cm-blameMark:hover .cm-blameName, .cm-blameMark:hover .cm-blameAge': { color: 'var(--fg)' },
  '.cm-blameBar': { position: 'absolute', top: '0', right: '0', bottom: '0', width: `${BAR_PX}px` },
  ...Object.fromEntries(
    Array.from({ length: HEAT_STEPS }, (_, step) => [
      `.cm-blameMark[data-heat="${step}"] .cm-blameBar`,
      { backgroundColor: `var(--blame-heat-${step})` },
    ]),
  ),
  // Without the theme's colours there is no band: a gap in the bar parts the runs.
  '@media (forced-colors: active)': {
    '.cm-blameMark[data-heat] .cm-blameBar': { forcedColorAdjust: 'none', backgroundColor: 'CanvasText' },
    '.cm-blameMark[data-parted] .cm-blameBar': { top: '2px' },
  },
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
          const mark = markAt(view.state, value, line.from);
          if (!mark) return null;
          const { commit } = mark;
          const above = line.from > 0 ? commitAt(view.state, value, line.from - 1) : null;
          const first = above?.id !== commit.id;
          const words = first ? { name: nameOf(commit), age: shortAge(commit.time, value.now) } : null;
          const heat = value.heats.get(commit.id) ?? 0;
          return new Who(commit, heat, words, mark.band, first && above !== null, hooks);
        },
        lineMarkerChange: (u) => u.startState.field(blamed, false) !== u.state.field(blamed, false),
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
