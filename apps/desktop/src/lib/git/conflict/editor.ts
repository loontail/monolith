// The conflict view's editor (docs/design/redesign/git.md 2.10): each block of conflict markers in the text
// shows as a card with its sides; a side, the other or both take its place in the text, and Edit shows
// the markers as text again. Every change is one of the editor's, so Ctrl+Z takes it back.

import { EditorState, StateEffect, StateField, type Extension, type Text } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { blocksIn, taken, type MarkerBlock, type Take } from './markers';

/** A block of the text, and where it is. */
export interface PlacedBlock {
  readonly block: MarkerBlock;
  /** The start of its opening marker's line. */
  readonly from: number;
  /** The end of its closing marker's line. */
  readonly to: number;
  readonly lines: {
    readonly current: readonly string[];
    readonly base: readonly string[] | null;
    readonly incoming: readonly string[];
  };
}

/** What a card is drawn with; the view mounts its own component and gives back how to remove it. */
export interface CardHost {
  mount(target: HTMLElement, card: { placed: PlacedBlock; index: number; view: EditorView }): () => void;
}

function linesOf(doc: Text): string[] {
  const out: string[] = [];
  for (let i = 1; i <= doc.lines; i++) out.push(doc.line(i).text);
  return out;
}

/** The blocks of a document, placed. */
export function placedBlocks(doc: Text): PlacedBlock[] {
  const lines = linesOf(doc);
  const span = (from: number, to: number) => lines.slice(from, to);
  return blocksIn(lines).map((block) => ({
    block,
    from: doc.line(block.start + 1).from,
    to: doc.line(block.end + 1).to,
    lines: {
      current: span(block.current.from, block.current.to),
      base: block.base ? span(block.base.from, block.base.to) : null,
      incoming: span(block.incoming.from, block.incoming.to),
    },
  }));
}

/** Blocks the user asked to see as text, by where they start. */
const showText = StateEffect.define<number>();

const asText = StateField.define<readonly number[]>({
  create: () => [],
  update(value, tr) {
    let next = tr.docChanged ? value.map((pos) => tr.changes.mapPos(pos, 1)) : value;
    for (const effect of tr.effects) if (effect.is(showText)) next = [...next, effect.value];
    return next;
  },
});

/** The blocks of the text, read again when it changes. */
export const blocksField = StateField.define<readonly PlacedBlock[]>({
  create: (state) => placedBlocks(state.doc),
  update: (value, tr) => (tr.docChanged ? placedBlocks(tr.state.doc) : value),
});

class CardWidget extends WidgetType {
  readonly #placed: PlacedBlock;
  readonly #index: number;
  readonly #host: CardHost;
  readonly #release = new WeakMap<HTMLElement, () => void>();

  constructor(placed: PlacedBlock, index: number, host: CardHost) {
    super();
    this.#placed = placed;
    this.#index = index;
    this.#host = host;
  }

  /** The same sides and names: the card on screen stays. */
  override eq(other: CardWidget): boolean {
    const [a, b] = [this.#placed, other.#placed];
    return (
      this.#index === other.#index &&
      a.block.currentLabel === b.block.currentLabel &&
      a.block.incomingLabel === b.block.incomingLabel &&
      JSON.stringify(a.lines) === JSON.stringify(b.lines)
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const dom = document.createElement('div');
    dom.dataset.gitConflictCard = String(this.#index);
    this.#release.set(dom, this.#host.mount(dom, { placed: this.#placed, index: this.#index, view }));
    return dom;
  }

  override destroy(dom: HTMLElement): void {
    this.#release.get(dom)?.();
  }

  override get estimatedHeight(): number {
    const { current, incoming } = this.#placed.lines;
    return 104 + 21 * (current.length + incoming.length);
  }
}

function cards(host: CardHost): Extension {
  return StateField.define<DecorationSet>({
    create: (state) => decorate(state, host),
    update: (value, tr) =>
      tr.docChanged || tr.effects.some((e) => e.is(showText)) ? decorate(tr.state, host) : value,
    provide: (field) => EditorView.decorations.from(field),
  });
}

function decorate(state: EditorState, host: CardHost): DecorationSet {
  const text = state.field(asText);
  const ranges = state
    .field(blocksField)
    .flatMap((placed, index) =>
      text.includes(placed.from)
        ? []
        : [
            Decoration.replace({ widget: new CardWidget(placed, index, host), block: true }).range(
              placed.from,
              placed.to,
            ),
          ],
    );
  return Decoration.set(ranges);
}

/** The card extension: the blocks, which of them show as text, and their cards. */
export function conflictCards(host: CardHost): Extension {
  return [asText, blocksField, cards(host)];
}

/** The text that takes a block's place, and the range it replaces with the line break after it. */
function replacement(
  state: EditorState,
  all: readonly string[],
  placed: PlacedBlock,
  how: Take,
): { from: number; to: number; insert: string } {
  const kept = taken(placed.block, how).flatMap((s) => all.slice(s.from, s.to));
  const atEnd = placed.to >= state.doc.length;
  if (kept.length === 0) {
    // Nothing is left of it: its lines go, and one line break with them.
    return atEnd
      ? { from: Math.max(0, placed.from - 1), to: placed.to, insert: '' }
      : { from: placed.from, to: placed.to + 1, insert: '' };
  }
  return { from: placed.from, to: placed.to, insert: kept.join(state.lineBreak) };
}

/** One block takes a side, the other or both. */
export function takeBlock(view: EditorView, index: number, how: Take): boolean {
  const placed = view.state.field(blocksField)[index];
  if (!placed) return false;
  const change = replacement(view.state, linesOf(view.state.doc), placed, how);
  view.dispatch({
    changes: change,
    selection: { anchor: change.from },
    scrollIntoView: true,
    userEvent: 'input',
  });
  return true;
}

/** Every block takes the same side: one change, one Undo. */
export function takeAll(view: EditorView, how: Exclude<Take, 'both'>): boolean {
  const blocks = view.state.field(blocksField);
  if (blocks.length === 0) return false;
  const all = linesOf(view.state.doc);
  view.dispatch({
    changes: blocks.map((placed) => replacement(view.state, all, placed, how)),
    userEvent: 'input',
  });
  return true;
}

/** A block's markers as text, to be edited by hand. */
export function editBlock(view: EditorView, index: number): boolean {
  const placed = view.state.field(blocksField)[index];
  if (!placed) return false;
  view.dispatch({
    effects: showText.of(placed.from),
    selection: { anchor: placed.from },
    scrollIntoView: true,
  });
  view.focus();
  return true;
}

/** The block the caret is in, or the first one after it; else the last. */
export function blockAtCaret(state: EditorState): number {
  const blocks = state.field(blocksField);
  const head = state.selection.main.head;
  const at = blocks.findIndex((b) => b.to >= head);
  return at < 0 ? blocks.length - 1 : at;
}

/** F7 and Shift+F7: the caret goes to the next or the last block. */
export function goToBlock(view: EditorView, step: 1 | -1): boolean {
  const blocks = view.state.field(blocksField);
  if (blocks.length === 0) return false;
  const head = view.state.selection.main.head;
  const next =
    step > 0
      ? (blocks.find((b) => b.from > head) ?? blocks[0])
      : (blocks.findLast((b) => b.to < head) ?? blocks.at(-1));
  if (!next) return false;
  view.dispatch({
    selection: { anchor: next.from },
    effects: EditorView.scrollIntoView(next.from, { y: 'center' }),
  });
  return true;
}
