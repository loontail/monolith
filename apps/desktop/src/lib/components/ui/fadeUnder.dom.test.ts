// What a row shows over its end fades the words under it, and only words that reach the fade take it:
// read as the pointer or the keys come to the row and while they stay, the mark gone with them.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OVER_CLEAR, fadeUnder, paintsPast, type Over } from './fadeUnder';

/** What the page lays out, where nothing is: each element's boxes and each text's line boxes. */
const boxes = new Map<Node, DOMRect[]>();
const union = (list: DOMRect[]): DOMRect => {
  if (list.length === 0) return new DOMRect(0, 0, 0, 0);
  const left = Math.min(...list.map((r) => r.left));
  const top = Math.min(...list.map((r) => r.top));
  const right = Math.max(...list.map((r) => r.right));
  const bottom = Math.max(...list.map((r) => r.bottom));
  return new DOMRect(left, top, right - left, bottom - top);
};
/** `node` laid out in boxes of [x, y, width, height]. */
function lay<T extends Node>(node: T, ...at: [number, number, number, number][]): T {
  boxes.set(
    node,
    at.map(([x, y, w, h]) => new DOMRect(x, y, w, h)),
  );
  return node;
}

const own = (name: 'getBoundingClientRect' | 'getClientRects') =>
  Object.getOwnPropertyDescriptor(Element.prototype, name);
const kept = { box: own('getBoundingClientRect'), rects: own('getClientRects') };
const keptRange = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects');

beforeEach(() => {
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
    configurable: true,
    value(this: Element) {
      return union(boxes.get(this) ?? []);
    },
  });
  Object.defineProperty(Element.prototype, 'getClientRects', {
    configurable: true,
    value(this: Element) {
      return boxes.get(this) ?? [];
    },
  });
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    value(this: Range) {
      return boxes.get(this.startContainer) ?? [];
    },
  });
});

afterEach(() => {
  boxes.clear();
  document.body.replaceChildren();
  if (kept.box) Object.defineProperty(Element.prototype, 'getBoundingClientRect', kept.box);
  if (kept.rects) Object.defineProperty(Element.prototype, 'getClientRects', kept.rects);
  if (keptRange) Object.defineProperty(Range.prototype, 'getClientRects', keptRange);
  else delete (Range.prototype as { getClientRects?: unknown }).getClientRects;
});

/** An element of `tag` with `style`, laid out at `at`, holding `kids`. */
function el(
  tag: string,
  at: [number, number, number, number] | null,
  style: string,
  ...kids: Node[]
): HTMLElement {
  const node = document.createElement(tag);
  node.setAttribute('style', style);
  node.append(...kids);
  if (at) lay(node, at);
  return node;
}
/** A text whose line boxes are `at`. */
const text = (words: string, ...at: [number, number, number, number][]) =>
  lay(document.createTextNode(words), ...at);

describe('what the words paint', () => {
  it('reaches as far as their text does', () => {
    const words = el('span', [0, 0, 300, 20], '', text('Two callers', [0, 0, 120, 20]));
    document.body.append(words);
    expect(paintsPast(words, 200)).toBe(false);
    expect(paintsPast(words, 100)).toBe(true);
  });

  it('as far as what clips them lets them show', () => {
    // A line cut by the browser (`truncate`): its text runs on past its box, unseen there.
    const line = el('span', [0, 0, 150, 20], 'overflow-x: hidden', text('a very long line', [0, 0, 400, 20]));
    const words = el('div', [0, 0, 300, 20], '', line);
    document.body.append(words);
    expect(paintsPast(words, 160)).toBe(false);
    expect(paintsPast(words, 140)).toBe(true);
  });

  it('counts a cut text to its box’s end, its ellipsis last, and not its hidden part', () => {
    const hidden = el('span', null, 'opacity: 0', text('runtime/src', [90, 0, 200, 20]));
    const cut = el('span', [0, 0, 140, 20], 'overflow-x: hidden', text('crates/', [0, 0, 80, 20]), hidden);
    cut.setAttribute('data-cut', 'end');
    document.body.append(cut);
    expect(paintsPast(cut, 150)).toBe(false);
    expect(paintsPast(cut, 130)).toBe(true);
    // Whole, only what it shows counts.
    cut.removeAttribute('data-cut');
    expect(paintsPast(cut, 130)).toBe(false);
  });

  it('skips what is unseen or clipped away whole, counts a box that paints', () => {
    const away = el('span', [200, 0, 40, 20], 'clip-path: inset(50%)', text('Edit', [200, 0, 40, 20]));
    const words = el('span', [0, 0, 300, 20], '', text('main.rs', [0, 0, 60, 20]), away);
    document.body.append(words);
    expect(paintsPast(words, 100)).toBe(false);
    // Code's ground reaches past its text.
    const code = el('code', [60, 0, 48, 20], 'background-color: rgb(40, 40, 40)', text('x', [65, 0, 38, 20]));
    words.append(code);
    expect(paintsPast(words, 104)).toBe(true);
    code.style.backgroundColor = 'rgba(0, 0, 0, 0)';
    expect(paintsPast(words, 104)).toBe(false);
  });

  it('below a line, only what paints there', () => {
    // Two lines of a paragraph: the first long, the last short.
    const para = el(
      'p',
      [0, 0, 400, 40],
      '',
      text('the first line runs long, the last is short', [0, 0, 390, 20], [0, 20, 80, 20]),
    );
    document.body.append(para);
    expect(paintsPast(para, 200)).toBe(true);
    expect(paintsPast(para, 200, 20)).toBe(false);
    expect(paintsPast(para, 60, 20)).toBe(true);
  });
});

describe('the mark of a row whose words end before the fade', () => {
  /** A row 300 px wide whose words end at `end` px; what stands over its end starts at 220. */
  function row(end: number): { row: HTMLElement; words: HTMLElement; line: Text } {
    const line = text('words', [0, 0, end, 20]);
    const words = el('span', [0, 0, 300, 20], '', line);
    const over = el('span', [220, 0, 80, 20], '', text('Edit', [230, 0, 30, 20]));
    over.setAttribute('data-over', '');
    const box = el('div', [0, 0, 300, 20], '', words, over);
    document.body.append(box);
    return { row: box, words, line };
  }
  const find = (box: HTMLElement): Over | null => {
    const over = box.querySelector('[data-over]');
    const mark = box.firstElementChild;
    if (!over || !(mark instanceof HTMLElement)) return null;
    return { mark, limit: over.getBoundingClientRect().left - 20, over };
  };

  it('is read as the pointer comes, and goes with it', () => {
    const { row: box, words } = row(120);
    const stop = fadeUnder(find)(box);
    // At rest nothing is read: a row not read fades as it always did.
    expect(words.hasAttribute(OVER_CLEAR)).toBe(false);
    box.dispatchEvent(new PointerEvent('pointerenter'));
    expect(words.hasAttribute(OVER_CLEAR)).toBe(true);
    box.dispatchEvent(new PointerEvent('pointerleave'));
    expect(words.hasAttribute(OVER_CLEAR)).toBe(false);
    if (typeof stop === 'function') stop();
  });

  it('is not set where the words reach the fade', () => {
    const { row: box, words } = row(210);
    fadeUnder(find)(box);
    box.dispatchEvent(new PointerEvent('pointerenter'));
    expect(words.hasAttribute(OVER_CLEAR)).toBe(false);
  });

  it('is read as the keys come, stays while they are in the row, and goes with them', () => {
    const { row: box, words } = row(120);
    const inside = document.createElement('button');
    box.append(inside);
    const outside = document.createElement('button');
    document.body.append(outside);
    fadeUnder(find)(box);
    box.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(words.hasAttribute(OVER_CLEAR)).toBe(true);
    box.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: inside }));
    expect(words.hasAttribute(OVER_CLEAR)).toBe(true);
    box.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outside }));
    expect(words.hasAttribute(OVER_CLEAR)).toBe(false);
  });

  it('stays while the row holds what stands over its end on its own (its menu)', () => {
    const { row: box, words } = row(120);
    let open = true;
    fadeUnder(find, () => open)(box);
    box.dispatchEvent(new PointerEvent('pointerenter'));
    box.dispatchEvent(new PointerEvent('pointerleave'));
    expect(words.hasAttribute(OVER_CLEAR)).toBe(true);
    open = false;
    box.dispatchEvent(new PointerEvent('pointerenter'));
    box.dispatchEvent(new PointerEvent('pointerleave'));
    expect(words.hasAttribute(OVER_CLEAR)).toBe(false);
  });

  it('is read again as the words change while the pointer stays', async () => {
    const { row: box, words, line } = row(120);
    fadeUnder(find)(box);
    box.dispatchEvent(new PointerEvent('pointermove'));
    expect(words.hasAttribute(OVER_CLEAR)).toBe(true);
    // Longer words, as a streaming line grows: now they reach the fade.
    lay(line, [0, 0, 215, 20]);
    line.data = 'longer words';
    await Promise.resolve();
    expect(words.hasAttribute(OVER_CLEAR)).toBe(false);
  });

  it('takes its mark and its listeners away when the row goes', () => {
    const { row: box, words } = row(120);
    const stop = fadeUnder(find)(box);
    box.dispatchEvent(new PointerEvent('pointerenter'));
    expect(words.hasAttribute(OVER_CLEAR)).toBe(true);
    if (typeof stop === 'function') stop();
    expect(words.hasAttribute(OVER_CLEAR)).toBe(false);
    box.dispatchEvent(new PointerEvent('pointerenter'));
    expect(words.hasAttribute(OVER_CLEAR)).toBe(false);
  });

  it('marks nothing where nothing stands over the row now', () => {
    const { row: box, words } = row(120);
    fadeUnder(() => null)(box);
    box.dispatchEvent(new PointerEvent('pointerenter'));
    expect(words.hasAttribute(OVER_CLEAR)).toBe(false);
  });
});
