// A side of the merge tool, A or B, as an editor that reads only: its whole text, each conflict's
// hunk tinted in the side's colour, a head over each hunk with its box (the whole hunk into the
// output, or out of it), and on each of its lines a box of its own, shown on the line the pointer or
// the caret is on and wherever it is ticked. Space ticks the caret's line, Enter its whole hunk.

import { EditorState, Prec, StateEffect, StateField, type Extension, type Range } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  GutterMarker,
  WidgetType,
  gutter,
  keymap,
  type DecorationSet,
} from '@codemirror/view';
import { sizeOf, type Lines, type Picks, type Side } from './model';

export interface SideHost {
  readonly side: Side;
  readonly hunks: readonly Lines[];
  /** Mounts a hunk's head into `target`; gives back how to take it out. */
  head(target: HTMLElement, index: number): () => void;
  toggleLine(index: number, line: number): void;
  toggleHunk(index: number): void;
  /** A line's box for a screen reader: "Line 12 into the output". */
  lineLabel(line: number): string;
}

/** What is picked of every conflict, and the conflict the tool is at. */
export const setPicks = StateEffect.define<{ picks: readonly Picks[]; current: number }>();
/** The line the pointer is over, by its place in the text. */
const setHover = StateEffect.define<number | null>();

interface Shown {
  readonly picks: readonly Picks[];
  readonly current: number;
  readonly hover: number | null;
}

const shownField = StateField.define<Shown>({
  create: () => ({ picks: [], current: 0, hover: null }),
  update(value, tr) {
    let next = value;
    for (const e of tr.effects) {
      if (e.is(setPicks)) next = { ...next, ...e.value };
      if (e.is(setHover)) next = { ...next, hover: e.value };
    }
    return next;
  },
});

/** The hunk a line of the text is in, and where in it. */
function hunkAt(hunks: readonly Lines[], line: number): { index: number; offset: number } | null {
  const index = hunks.findIndex((h) => line >= h.from && line < h.to);
  const hunk = hunks[index];
  return hunk ? { index, offset: line - hunk.from } : null;
}

const pickedAt = (shown: Shown, side: Side, index: number, offset: number): boolean =>
  shown.picks[index]?.[side]?.includes(offset) ?? false;

class HeadWidget extends WidgetType {
  readonly #release = new WeakMap<HTMLElement, () => void>();

  constructor(
    readonly index: number,
    readonly host: SideHost,
  ) {
    super();
  }

  /** The same hunk: the head on screen stays and follows the picks itself. */
  override eq(other: HeadWidget): boolean {
    return other.index === this.index && other.host === this.host;
  }

  override toDOM(): HTMLElement {
    const dom = document.createElement('div');
    dom.className = 'cm-hunkHead';
    dom.dataset.mergeHead = String(this.index);
    this.#release.set(dom, this.host.head(dom, this.index));
    return dom;
  }

  override destroy(dom: HTMLElement): void {
    this.#release.get(dom)?.();
  }

  override get estimatedHeight(): number {
    return 30;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

function decorate(state: EditorState, host: SideHost): DecorationSet {
  const doc = state.doc;
  const shown = state.field(shownField);
  const marks: Range<Decoration>[] = [];
  host.hunks.forEach((hunk, index) => {
    const now = index === shown.current ? ' cm-hunkCurrent' : '';
    // The head stands over the hunk's first line; one with no lines stands where they would be.
    const at = hunk.from < doc.lines ? doc.line(hunk.from + 1).from : doc.length;
    const start = hunk.from < doc.lines || doc.length === 0 || doc.lineAt(doc.length).from === doc.length;
    marks.push(
      Decoration.widget({ widget: new HeadWidget(index, host), block: true, side: start ? -1 : 1 }).range(at),
    );
    for (let line = hunk.from; line < hunk.to && line < doc.lines; line++) {
      const on = pickedAt(shown, host.side, index, line - hunk.from) ? ' cm-hunkPicked' : '';
      marks.push(Decoration.line({ class: `cm-hunk${on}${now}` }).range(doc.line(line + 1).from));
    }
  });
  return Decoration.set(marks, true);
}

class BoxMarker extends GutterMarker {
  constructor(
    readonly on: boolean,
    readonly shown: boolean,
    readonly label: string,
  ) {
    super();
  }

  override eq(other: BoxMarker): boolean {
    return other.on === this.on && other.shown === this.shown && other.label === this.label;
  }

  override toDOM(): Node {
    const box = document.createElement('span');
    box.className = 'cm-pickBox';
    box.setAttribute('role', 'checkbox');
    box.setAttribute('aria-checked', String(this.on));
    box.setAttribute('aria-label', this.label);
    if (this.on) {
      box.dataset.on = '';
      // The check box's own mark.
      const svg = document.createElementNS(SVG, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', CHECK);
      svg.append(path);
      box.append(svg);
    }
    if (this.shown) box.dataset.shown = '';
    box.dataset.mergeLine = '';
    return box;
  }
}

const SVG = 'http://www.w3.org/2000/svg';
const CHECK = 'M20 6 9 17l-5-5';

/** The line of the caret, by its place in the text. */
const caretLine = (state: EditorState): number => state.doc.lineAt(state.selection.main.head).number - 1;

function boxes(host: SideHost): Extension {
  return gutter({
    class: 'cm-pickGutter',
    lineMarker(view, block) {
      const line = view.state.doc.lineAt(block.from).number - 1;
      const at = hunkAt(host.hunks, line);
      if (!at) return null;
      const shown = view.state.field(shownField);
      const on = pickedAt(shown, host.side, at.index, at.offset);
      const near = shown.hover === line || (view.hasFocus && caretLine(view.state) === line);
      return new BoxMarker(on, on || near, host.lineLabel(line));
    },
    lineMarkerChange: (update) =>
      update.selectionSet || update.focusChanged || update.transactions.some((tr) => tr.effects.length > 0),
    domEventHandlers: {
      mousedown(view, block, event) {
        const line = view.state.doc.lineAt(block.from).number - 1;
        const at = hunkAt(host.hunks, line);
        if (!at || (event as MouseEvent).button !== 0) return false;
        event.preventDefault();
        host.toggleLine(at.index, at.offset);
        return true;
      },
    },
  });
}

/** The pointer's line, for its box. */
const hover = EditorView.domEventHandlers({
  mousemove(event, view) {
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    const line = pos === null ? null : view.state.doc.lineAt(pos).number - 1;
    if (line !== view.state.field(shownField).hover) view.dispatch({ effects: setHover.of(line) });
    return false;
  },
  mouseleave(_event, view) {
    if (view.state.field(shownField).hover !== null) view.dispatch({ effects: setHover.of(null) });
    return false;
  },
});

function keys(host: SideHost): Extension {
  const at = (view: EditorView) => hunkAt(host.hunks, caretLine(view.state));
  return Prec.high(
    keymap.of([
      {
        key: 'Space',
        run: (view) => {
          const found = at(view);
          if (found) host.toggleLine(found.index, found.offset);
          return found !== null;
        },
      },
      {
        key: 'Enter',
        run: (view) => {
          const found = at(view);
          if (found) host.toggleHunk(found.index);
          return found !== null;
        },
      },
    ]),
  );
}

/** A side's own part: its hunks and their heads, the boxes of their lines, the keys. */
export function sideExtension(host: SideHost): Extension {
  return [
    EditorState.readOnly.of(true),
    shownField,
    EditorView.decorations.compute([shownField, 'doc'], (state) => decorate(state, host)),
    boxes(host),
    hover,
    keys(host),
  ];
}

/** The top of a hunk, px from the top of the side's text. */
export function hunkTop(view: EditorView, hunk: Lines): number {
  const doc = view.state.doc;
  const at = hunk.from < doc.lines ? doc.line(hunk.from + 1).from : doc.length;
  return view.lineBlockAt(at).top;
}

/** The bottom of a hunk, px from the top of the side's text. */
export function hunkBottom(view: EditorView, hunk: Lines): number {
  const doc = view.state.doc;
  if (sizeOf(hunk) === 0 || hunk.to > doc.lines) return hunkTop(view, hunk);
  return view.lineBlockAt(doc.line(hunk.to).from).bottom;
}
