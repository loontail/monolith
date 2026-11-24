// Claude's changes in the editor (W4-03; ide-layout §9): the lines a chat's changes added get
// a green tint and a bar in the gutter ("Edited by <chat>"); the lines they removed show
// above, struck through and not editable; each change has Keep and Revert. Registered in
// EDITOR_EXTENSIONS (`setup.ts`), so CodeEditor.svelte is unchanged.
//
// The file's tab feeds the changes that wait for review (`setReview`), and they are placed by
// `placeChanges` (review.ts) in the buffer's text. A reload from the disk places them again;
// the user's own typing moves the marks with the text and drops the marks of a change it
// touches (until the file is saved and the change looked up again). The buttons only raise
// a `dardanus-review` DOM event; the tab decides, from the user's click (C4).

import {
  RangeSet,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Transaction,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  GutterMarker,
  gutter,
  gutterLineClass,
  WidgetType,
} from '@codemirror/view';
import { placeChanges, type ReviewChange } from '../review';

/** A waiting change as the tab hands it over, with what its bar says. */
export interface ReviewMark {
  readonly change: ReviewChange;
  /** "Edited by <chat>": the bar's tooltip and the gutter's. */
  readonly label: string;
  readonly keep: string;
  readonly revert: string;
  /** Why the last revert did not happen, or null. */
  readonly note: string | null;
  /** A revert runs. */
  readonly busy: boolean;
  /** Revert is offered (a hunk; a file without unsaved edits). */
  readonly canRevert: boolean;
}

/** The event the buttons raise on the editor (`detail`: the change's id and the action). */
export const REVIEW_EVENT = 'dardanus-review';
export interface ReviewAction {
  id: string;
  action: 'keep' | 'revert';
}

/** Hands the tab's waiting changes to the editor (they are placed at once). */
export const setReview = StateEffect.define<readonly ReviewMark[]>();

/** One placed change: anchors in the document, mapped through edits. */
interface Spot {
  mark: ReviewMark;
  /** The start of the change's first line (or of the line its removed lines sit above). */
  from: number;
  /** The end of its last changed line. */
  to: number;
  added: number[];
  removed: { at: number; end: boolean; lines: string[] }[];
}

interface ReviewState {
  marks: readonly ReviewMark[];
  spots: Spot[];
}

/** The document's lines as `placeChanges` reads them (without the empty line after a final break). */
function docLines(state: EditorState): string[] {
  const doc = state.doc;
  const lines: string[] = [];
  const last = doc.line(doc.lines).length === 0 ? doc.lines - 1 : doc.lines;
  for (let n = 1; n <= last; n++) lines.push(doc.line(n).text);
  return lines;
}

/** Places the marks in the document. */
export function place(state: EditorState, marks: readonly ReviewMark[]): Spot[] {
  if (marks.length === 0) return [];
  const doc = state.doc;
  const placed = placeChanges(
    docLines(state),
    marks.map((m) => m.change),
  );
  const byId = new Map(marks.map((m) => [m.change.id, m]));
  const lineStart = (i: number) => (i < doc.lines ? doc.line(i + 1).from : doc.length);
  const lineEnd = (i: number) => (i < doc.lines ? doc.line(i + 1).to : doc.length);
  return placed.flatMap((p): Spot[] => {
    const mark = byId.get(p.id);
    if (!mark) return [];
    return [
      {
        mark,
        from: lineStart(p.from),
        to: p.added.length ? lineEnd(Math.max(p.from, p.to - 1)) : lineStart(p.from),
        added: p.added.map(lineStart),
        removed: p.removed.map((r) => ({
          at: lineStart(r.before),
          end: r.before >= doc.lines,
          lines: r.lines,
        })),
      },
    ];
  });
}

function mapSpots(spots: Spot[], tr: Transaction): Spot[] {
  const out: Spot[] = [];
  for (const s of spots) {
    // The user's edit inside a change: its marks go (the text is not Claude's alone now).
    if (tr.changes.touchesRange(s.from, s.to)) continue;
    const doc = tr.state.doc;
    const start = (pos: number) => doc.lineAt(tr.changes.mapPos(pos, 1)).from;
    out.push({
      ...s,
      from: start(s.from),
      to: tr.changes.mapPos(s.to, -1),
      added: s.added.map(start),
      removed: s.removed.map((r) => ({ ...r, at: r.end ? doc.length : start(r.at) })),
    });
  }
  return out;
}

export const reviewField = StateField.define<ReviewState>({
  create: () => ({ marks: [], spots: [] }),
  update(value, tr) {
    let next = value;
    for (const e of tr.effects)
      if (e.is(setReview)) next = { marks: e.value, spots: place(tr.state, e.value) };
    if (next === value && tr.docChanged && value.marks.length > 0)
      next = tr.isUserEvent('reload')
        ? { marks: value.marks, spots: place(tr.state, value.marks) }
        : { marks: value.marks, spots: mapSpots(value.spots, tr) };
    return next;
  },
});

class RemovedWidget extends WidgetType {
  constructor(
    readonly lines: readonly string[],
    readonly bar: ReviewMark | null,
  ) {
    super();
  }

  override eq(other: RemovedWidget): boolean {
    return (
      other.lines.join('\n') === this.lines.join('\n') &&
      JSON.stringify(other.bar && { ...other.bar, change: other.bar.change.id }) ===
        JSON.stringify(this.bar && { ...this.bar, change: this.bar.change.id })
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('div');
    box.className = 'cm-reviewBlock';
    const bar = this.bar;
    if (bar) {
      const row = document.createElement('div');
      row.className = 'cm-reviewBar';
      row.dataset.reviewChange = bar.change.id;
      const who = document.createElement('span');
      who.className = 'cm-reviewWho';
      who.textContent = bar.note ?? bar.label;
      if (bar.note) who.classList.add('cm-reviewNote');
      row.append(who);
      const button = (text: string, action: ReviewAction['action'], enabled: boolean) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `cm-reviewButton cm-review-${action}`;
        b.textContent = text;
        b.disabled = !enabled || bar.busy;
        b.dataset.reviewAction = action;
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', () => {
          const detail: ReviewAction = { id: bar.change.id, action };
          view.dom.dispatchEvent(new CustomEvent(REVIEW_EVENT, { detail, bubbles: true }));
        });
        return b;
      };
      row.append(button(bar.keep, 'keep', true), button(bar.revert, 'revert', bar.canRevert));
      box.append(row);
    }
    for (const line of this.lines) {
      const el = document.createElement('div');
      el.className = 'cm-reviewRemoved';
      el.textContent = line || ' ';
      box.append(el);
    }
    return box;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

const addedLine = Decoration.line({ class: 'cm-reviewAdded' });

function decorations(spots: readonly Spot[]): DecorationSet {
  const ranges = [];
  for (const s of spots) {
    // The bar goes with the first block of removed lines, else above the first added line.
    const first = s.removed[0];
    const barAbove = !first || (s.added[0] !== undefined && s.added[0] < first.at);
    if (barAbove)
      ranges.push(
        Decoration.widget({ widget: new RemovedWidget([], s.mark), block: true, side: -2 }).range(s.from),
      );
    s.removed.forEach((r, i) =>
      ranges.push(
        Decoration.widget({
          widget: new RemovedWidget(r.lines, !barAbove && i === 0 ? s.mark : null),
          block: true,
          side: r.end ? 1 : -1,
        }).range(r.at),
      ),
    );
    for (const at of s.added) ranges.push(addedLine.range(at));
  }
  return Decoration.set(ranges, true);
}

class ReviewMarker extends GutterMarker {
  constructor(readonly label: string) {
    super();
  }
  override eq(other: ReviewMarker): boolean {
    return other.label === this.label;
  }
  override toDOM(): Node {
    const el = document.createElement('div');
    el.className = 'cm-reviewed';
    el.title = this.label;
    return el;
  }
}

class LineClass extends GutterMarker {
  override elementClass = 'cm-reviewLine';
}
const lineClass = new LineClass();

const gutterMarks = (spots: readonly Spot[]) =>
  RangeSet.of(
    spots.flatMap((s) => s.added.map((at) => new ReviewMarker(s.mark.label).range(at))),
    true,
  );

const theme = EditorView.baseTheme({
  '.cm-reviewAdded': { backgroundColor: 'var(--editor-review-added)' },
  '.cm-reviewBlock': { fontFamily: 'var(--font-mono)' },
  '.cm-reviewRemoved': {
    backgroundColor: 'var(--editor-review-removed)',
    color: 'var(--muted-foreground)',
    textDecoration: 'line-through',
    textDecorationColor: 'var(--faint)',
    whiteSpace: 'pre',
    padding: '0 6px 0 4px',
    userSelect: 'none',
  },
  '.cm-reviewBar': {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    height: '22px',
    padding: '0 8px 0 4px',
    fontFamily: 'var(--font-sans)',
    fontSize: '11.5px',
    color: 'var(--muted-foreground)',
    borderTop: '1px solid var(--border)',
  },
  '.cm-reviewWho': {
    flex: '1',
    minWidth: '0',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  '.cm-reviewNote': { color: 'var(--state-attention)' },
  '.cm-reviewButton': {
    height: '18px',
    padding: '0 7px',
    borderRadius: '4px',
    border: '1px solid var(--border-strong)',
    backgroundColor: 'var(--background)',
    color: 'var(--foreground)',
    fontSize: '11.5px',
    cursor: 'pointer',
  },
  '.cm-reviewButton:hover:not(:disabled)': { backgroundColor: 'var(--hover)' },
  '.cm-reviewButton:disabled': { opacity: '0.5', cursor: 'default' },
  '.cm-reviewGutter': { width: '3px' },
  '.cm-reviewGutter .cm-gutterElement': { padding: '0' },
  '.cm-reviewGutter .cm-reviewed': { height: '100%', backgroundColor: 'var(--state-done)' },
  // A line Claude's change added says so; the plain "changed on disk" bar steps back.
  '.cm-changeBar .cm-reviewLine.cm-changed, .cm-changeBar .cm-reviewLine .cm-changed': { opacity: '0' },
});

/** The extension (the registry's `review` entry). */
export function reviewMarks(): Extension {
  return [
    reviewField,
    EditorView.decorations.from(reviewField, (v) => decorations(v.spots)),
    gutter({ class: 'cm-reviewGutter', markers: (view) => gutterMarks(view.state.field(reviewField).spots) }),
    gutterLineClass.compute([reviewField], (state) =>
      RangeSet.of(
        state.field(reviewField).spots.flatMap((s) => s.added.map((at) => lineClass.range(at))),
        true,
      ),
    ),
    theme,
  ];
}

/** What the editor draws, in document order (tests): added lines, removed blocks and bars. */
export function drawn(
  state: EditorState,
): { at: number; added?: true; removed?: string[]; bar?: string; revert?: boolean }[] {
  const out: { at: number; added?: true; removed?: string[]; bar?: string; revert?: boolean }[] = [];
  decorations(state.field(reviewField).spots).between(0, state.doc.length, (from, _to, deco) => {
    const widget = deco.spec.widget as RemovedWidget | undefined;
    if (!widget) out.push({ at: state.doc.lineAt(from).number, added: true });
    else
      out.push({
        at: state.doc.lineAt(from).number,
        ...(widget.lines.length ? { removed: [...widget.lines] } : {}),
        ...(widget.bar
          ? { bar: widget.bar.change.id, revert: widget.bar.canRevert && !widget.bar.busy }
          : {}),
      });
  });
  return out;
}

/** The changes the editor shows now (tests, and the tab's "N changes here"). */
export const shownChanges = (state: EditorState): string[] =>
  (state.field(reviewField, false)?.spots ?? []).map((s) => s.mark.change.id);
