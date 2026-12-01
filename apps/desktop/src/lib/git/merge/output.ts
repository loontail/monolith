// The merge tool's output as an editor: the merged file, with a block in each conflict's place
// that holds the lines picked in A and B, or what was typed into it, or a hole. A pick replaces the
// block's text and is one of the editor's changes, so Ctrl+Z takes it back, with what was picked
// before. What is typed inside a block is its own and stays until a pick takes its place. The line
// breaks around a block are kept: a key cannot join its lines with the text around it.

import { invertedEffects, isolateHistory } from '@codemirror/commands';
import {
  EditorState,
  StateEffect,
  StateField,
  Text,
  type ChangeDesc,
  type Extension,
  type Range,
  type Transaction,
} from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { origins, picked, pickedLines, type KeptBlock, type MergeModel, type Picks } from './model';

/** A block of the output: where it is, what is picked, and whether it was typed in since. */
export type Block = KeptBlock;

/** A block's picks and whether it was typed in; a pick sends the text that goes with it. */
export const setBlock = StateEffect.define<{ index: number; picks: Picks; typed: boolean }>();
/** The conflict the tool is at. */
export const setCurrent = StateEffect.define<number>();

/** Where a block may be typed into: it is its document's last, or empty. */
const open = (b: Block, end: number): boolean => b.to === end || b.from === b.to;

/** A user's change touches a block: an insertion at its start or in it, a deletion over it. */
function touches(changes: ChangeDesc, b: Block, end: number): boolean {
  let hit = false;
  changes.iterChangedRanges((fromA, toA) => {
    if (hit) return;
    hit =
      fromA === toA
        ? (fromA >= b.from && fromA < b.to) || (fromA === b.to && open(b, end))
        : fromA < b.to && toA > b.from;
  });
  return hit;
}

export const blocksField = StateField.define<readonly Block[]>({
  create: () => [],
  update(blocks, tr) {
    let next = blocks;
    if (tr.docChanged) {
      const end = tr.startState.doc.length;
      const own = new Set(
        tr.effects.filter((e) => e.is(setBlock)).map((e) => (e.value as { index: number }).index),
      );
      const history = tr.isUserEvent('undo') || tr.isUserEvent('redo');
      next = blocks.map((b, i) => ({
        ...b,
        from: tr.changes.mapPos(b.from, -1),
        to: tr.changes.mapPos(b.to, open(b, end) ? 1 : -1),
        typed: b.typed || (!history && !own.has(i) && touches(tr.changes, b, end)),
      }));
    }
    for (const e of tr.effects)
      if (e.is(setBlock))
        next = next.map((b, i) =>
          i === e.value.index ? { ...b, picks: e.value.picks, typed: e.value.typed } : b,
        );
    return next;
  },
});

export const currentField = StateField.define<number>({
  create: () => 0,
  update: (value, tr) => tr.effects.reduce((v, e) => (e.is(setCurrent) ? e.value : v), value),
});

/** A block has nothing picked and nothing typed: Save waits for it. */
export const isHole = (b: Block): boolean => !b.typed && !picked(b.picks);

/** Ctrl+Z gives a block back what was picked and typed before, with its text. */
const undoable = invertedEffects.of((tr: Transaction) => {
  const before = tr.startState.field(blocksField, false);
  const after = tr.state.field(blocksField, false);
  if (!before || !after || before === after) return [];
  return before.flatMap((b, index) => {
    const now = after[index];
    return now && (now.picks !== b.picks || now.typed !== b.typed)
      ? [setBlock.of({ index, picks: b.picks, typed: b.typed })]
      : [];
  });
});

/** The line breaks around each block: no key joins its lines with what stands around it. */
const keepBreaks = EditorState.changeFilter.of((tr) => {
  if (tr.effects.some((e) => e.is(setBlock)) || tr.isUserEvent('undo') || tr.isUserEvent('redo')) return true;
  const doc = tr.startState.doc;
  const kept: [number, number][] = [];
  for (const b of tr.startState.field(blocksField)) {
    if (b.from > 0) kept.push([b.from - 1, b.from]);
    if (b.to > b.from && b.to > 0 && doc.lineAt(b.to).from === b.to) kept.push([b.to - 1, b.to]);
  }
  kept.sort((x, y) => x[0] - y[0]);
  // Two breaks side by side stay two ranges: what is typed between them (on a hole's line) goes in.
  const flat: number[] = [];
  for (const [from, to] of kept) {
    if (flat.length > 0 && from < (flat.at(-1) ?? 0)) flat[flat.length - 1] = Math.max(flat.at(-1) ?? 0, to);
    else flat.push(from, to);
  }
  return flat.length > 0 ? flat : true;
});

/** What the output says of its blocks. */
export interface OutputWords {
  /** The head over a block: "Conflict 2", and what it holds ("From A", "Typed"). */
  head(index: number, block: Block): { name: string; holds: string };
  /** On the hole's line: what goes there. */
  hole(index: number): string;
  /** A block with nothing in it that is no hole: an empty side taken, or all of it deleted. */
  empty(index: number): string;
}

class HeadWidget extends WidgetType {
  constructor(
    readonly name: string,
    readonly holds: string,
    readonly current: boolean,
  ) {
    super();
  }

  override eq(other: HeadWidget): boolean {
    return other.name === this.name && other.holds === this.holds && other.current === this.current;
  }

  override toDOM(): HTMLElement {
    const dom = document.createElement('div');
    dom.className = 'cm-mergeHead';
    if (this.current) dom.dataset.current = '';
    const name = document.createElement('span');
    name.dataset.headName = '';
    name.textContent = this.name;
    const holds = document.createElement('span');
    holds.textContent = this.holds;
    dom.append(name, holds);
    dom.dataset.mergeBlockHead = '';
    return dom;
  }

  override get estimatedHeight(): number {
    return 26;
  }
}

class HoleWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly look = 'cm-mergeHoleText',
  ) {
    super();
  }

  override eq(other: HoleWidget): boolean {
    return other.text === this.text && other.look === this.look;
  }

  override toDOM(): HTMLElement {
    const dom = document.createElement(this.look === 'cm-mergeHoleText' ? 'span' : 'div');
    dom.className = this.look;
    dom.textContent = this.text;
    dom.dataset.mergeHole = '';
    return dom;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

function decorate(state: EditorState, model: MergeModel, words: OutputWords): DecorationSet {
  const doc = state.doc;
  const current = state.field(currentField);
  const marks: Range<Decoration>[] = [];
  state.field(blocksField).forEach((b, index) => {
    const now = index === current ? ' cm-mergeCurrent' : '';
    const hole = isHole(b);
    const start = doc.lineAt(b.from).from === b.from;
    const head = words.head(index, b);
    marks.push(
      Decoration.widget({
        widget: new HeadWidget(head.name, head.holds, index === current),
        block: start,
        side: start ? -2 : 1,
      }).range(b.from),
    );
    const first = doc.lineAt(b.from).number;
    // The block's last line: the one its end is in, or before it where it ends with a break.
    const last =
      b.to > b.from
        ? doc.lineAt(b.to === doc.length && doc.lineAt(b.to).from !== b.to ? b.to : b.to - 1).number
        : first - 1;
    const from = origins(model, index, b.picks);
    for (let n = first; n <= last; n++) {
      const kind = hole ? 'Hole' : b.typed ? 'Typed' : from[n - first]?.side === 'b' ? 'B' : 'A';
      marks.push(Decoration.line({ class: `cm-mergeLine cm-merge${kind}${now}` }).range(doc.line(n).from));
    }
    if (hole) {
      // The hole's own empty line says what goes there.
      marks.push(Decoration.widget({ widget: new HoleWidget(words.hole(index)), side: 1 }).range(b.from));
    } else if (b.from === b.to) {
      // Nothing is there (an empty side taken, or all of it deleted): a row of its own says so.
      const widget = new HoleWidget(words.empty(index), `cm-mergeEmpty${now}`);
      marks.push(Decoration.widget({ widget, block: start, side: start ? -1 : 1 }).range(b.from));
    }
  });
  return Decoration.set(marks, true);
}

/** The output editor's own part: its blocks, the conflict it is at, their looks, Undo of picks. */
export function outputExtension(model: MergeModel, blocks: readonly Block[], words: OutputWords): Extension {
  return [
    blocksField.init(() => blocks),
    currentField,
    undoable,
    keepBreaks,
    EditorView.decorations.compute([blocksField, currentField, 'doc'], (state) =>
      decorate(state, model, words),
    ),
  ];
}

/** The editor's lines of a block's picks: the hole's empty line where nothing is picked. */
function textOf(model: MergeModel, index: number, picks: Picks, last: boolean): Text {
  if (!picked(picks)) return Text.of(['', '']);
  const got = pickedLines(model, index, picks);
  if (got.lines.length === 0) return Text.empty;
  return Text.of(last && !got.ends ? got.lines : [...got.lines, '']);
}

/** New picks for conflicts: their text in the blocks' places, one change (one Undo). */
export function pick(view: EditorView, model: MergeModel, next: readonly (readonly [number, Picks])[]): void {
  const state = view.state;
  const blocks = state.field(blocksField);
  const end = state.doc.length;
  const changes = next.flatMap(([index, picks]) => {
    const b = blocks[index];
    if (!b) return [];
    // A block that ends the file ends as its last picked line does in its side, with a line break
    // or without one, whatever the text it replaces had (a hole always has one).
    const last = b.to === end;
    return [{ from: b.from, to: b.to, insert: textOf(model, index, picks, last) }];
  });
  const effects = next.map(([index, picks]) => setBlock.of({ index, picks, typed: false }));
  // Each pick is a step of its own for Ctrl+Z.
  view.dispatch({ changes, effects, userEvent: 'input.pick', annotations: isolateHistory.of('full') });
}

/** The conflict the tool is at, and the caret at its start. */
export function goTo(view: EditorView, index: number, focus = false): void {
  const b = view.state.field(blocksField)[index];
  if (!b) return;
  view.dispatch({ effects: setCurrent.of(index), selection: focus ? { anchor: b.from } : undefined });
}

/** The editor's text of the output, as kept: each line break one character. */
export const docText = (state: EditorState): string => state.doc.toString();
