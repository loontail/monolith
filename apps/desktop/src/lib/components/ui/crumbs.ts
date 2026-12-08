// The separators of a head's path (`Crumbs`) stand optically between the words on their two sides:
// as far from the ink of the one as from the ink of the other. A separator has the same room on its
// two sides, but the glyphs next to it bring blank of their own into the gaps, an "L" more than a
// "t", an icon its own; so its glyph is moved by half the difference (`translate`: nothing else
// moves and no width changes, so the row's widths stay what layout gives them). The ink is measured:
// a text's first or last glyph in its own font (a canvas's measure of the glyph, where the page lays
// it out), a cut text's ellipsis, an icon's drawing with its line. Measured again when the row or one
// of its parts changes its size or its words, and when fonts load; each time from where the glyph
// stands without its move, so where it ends depends on the row as it is, not on what was measured
// before. Where nothing measures (no ResizeObserver, no canvas) the separators stay in the middle of
// their room.

/** A move smaller than this, px, leaves the separator in the middle of its room. */
const SAME = 0.05;

const SHAPES = 'path, line, polyline, polygon, rect, circle, ellipse';

/**
 * How many times larger a glyph is measured: a canvas gives its ink in whole px, which at the size
 * of a head's words is a good part of the gap.
 */
const LARGER = 20;

let context: CanvasRenderingContext2D | null | undefined;

/** Where the ink of `char` in `el`'s font starts and ends, px from where the glyph starts. */
function glyphInk(el: Element, char: string): [number, number] | null {
  context ??= document.createElement('canvas').getContext('2d');
  if (!context) return null;
  const style = getComputedStyle(el);
  const size = Number.parseFloat(style.fontSize) * LARGER;
  context.font = `${style.fontStyle} ${style.fontWeight} ${size}px ${style.fontFamily}`;
  const ink = context.measureText(char);
  return [-ink.actualBoundingBoxLeft / LARGER, ink.actualBoundingBoxRight / LARGER];
}

/** An icon's drawing and the half of its line that stands outside it, px in the window. */
function iconInk(svg: SVGSVGElement): [number, number] | null {
  let [left, right] = [Infinity, -Infinity];
  for (const shape of svg.querySelectorAll(SHAPES)) {
    const box = shape.getBoundingClientRect();
    const style = getComputedStyle(shape);
    // The icons' lines are measured on the screen (`non-scaling-stroke`).
    const half = style.stroke === 'none' ? 0 : (Number.parseFloat(style.strokeWidth) || 0) / 2;
    left = Math.min(left, box.left - half);
    right = Math.max(right, box.right + half);
  }
  return left <= right ? [left, right] : null;
}

/** What `node` draws, in order: its words, its icons and a cut text's ellipsis, not what a cut text keeps unseen. */
function partsOf(node: Node, out: (Text | Element)[] = []): (Text | Element)[] {
  for (const child of node.childNodes) {
    if (child instanceof Text) {
      if (child.data.trim() !== '') out.push(child);
    } else if (child instanceof SVGSVGElement) out.push(child);
    else if (child instanceof HTMLElement && !child.hidden) {
      // A cut text (CutText): its ellipsis is drawn where its mark stands; the rest of it is not seen.
      if (child.classList.contains('mark')) out.push(child);
      else if (!child.classList.contains('hidden-part') && !child.classList.contains('gone'))
        partsOf(child, out);
    }
  }
  return out;
}

/** Whether the unit at `at` of `data` is the second half of a character of two (a surrogate pair). */
const secondHalf = (data: string, at: number): boolean => {
  const unit = data.charCodeAt(at);
  return unit >= 0xdc00 && unit <= 0xdfff && at > 0;
};

/** Where the ink of a text's first (`start`) or last character is, px in the window. */
function textEdge(text: Text, side: 'start' | 'end'): number | null {
  const data = text.data;
  const [first, end] = [data.search(/\S/u), data.trimEnd().length];
  const [from, to] =
    side === 'start'
      ? [first, first + (secondHalf(data, first + 1) ? 2 : 1)]
      : [end - (secondHalf(data, end - 1) ? 2 : 1), end];
  if (from < 0 || to <= from || !text.parentElement) return null;
  const range = document.createRange();
  range.setStart(text, from);
  range.setEnd(text, to);
  const box = range.getBoundingClientRect();
  const ink = glyphInk(text.parentElement, data.slice(from, to));
  if (!ink || box.width === 0) return null;
  return box.left + ink[side === 'start' ? 0 : 1];
}

/** Where the ink of what `el` draws starts or ends, px in the window; null where nothing is drawn. */
export function inkEdge(el: Element, side: 'start' | 'end'): number | null {
  const parts = partsOf(el);
  const part = side === 'start' ? parts[0] : parts.at(-1);
  if (!part) return null;
  if (part instanceof Text) return textEdge(part, side);
  if (part instanceof SVGSVGElement) return iconInk(part)?.[side === 'start' ? 0 : 1] ?? null;
  // An ellipsis drawn from its mark on.
  const ink = glyphInk(part, '…');
  return ink ? part.getBoundingClientRect().left + ink[side === 'start' ? 0 : 1] : null;
}

/** How far a separator moves, px: half of how much more room there is after its ink than before it. */
export function shiftOf(before: number, own: readonly [number, number], after: number): number {
  return (after - own[1] - (own[0] - before)) / 2;
}

/**
 * The `translate` of a separator whose ink was measured at `own` while it stood `now` px moved: its
 * move from where it stands without one ('' none), the same whatever moved it before.
 */
export function translateOf(
  before: number,
  own: readonly [number, number],
  after: number,
  now: number,
): string {
  const shift = shiftOf(before, [own[0] - now, own[1] - now], after);
  return Math.abs(shift) < SAME ? '' : `${shift.toFixed(2)}px`;
}

/** Each separator of `row` as far from the ink before it as from the ink after it. */
function centre(row: HTMLElement): void {
  for (const sep of row.querySelectorAll<HTMLElement>(':scope > [data-crumb-sep]')) {
    const [prev, next] = [sep.previousElementSibling, sep.nextElementSibling];
    if (!prev || !next || sep.getBoundingClientRect().width === 0) continue;
    const before = inkEdge(prev, 'end');
    const after = inkEdge(next, 'start');
    const own = [inkEdge(sep, 'start'), inkEdge(sep, 'end')] as const;
    if (before === null || after === null || own[0] === null || own[1] === null) continue;
    const now = Number.parseFloat(sep.style.translate) || 0;
    const to = translateOf(before, [own[0], own[1]], after, now);
    if (sep.style.translate !== to) sep.style.translate = to;
  }
}

/** Keeps the separators of the row `row` (`Crumbs`) between their neighbours' ink. Returns the end. */
export function centreSeparators(row: HTMLElement): () => void {
  if (typeof ResizeObserver === 'undefined' || typeof requestAnimationFrame !== 'function') return () => {};
  let frame = 0;
  const later = () => {
    if (frame === 0)
      frame = requestAnimationFrame(() => {
        frame = 0;
        centre(row);
      });
  };
  const sizes = new ResizeObserver(later);
  const watch = () => {
    sizes.disconnect();
    sizes.observe(row);
    for (const part of row.children) sizes.observe(part);
  };
  const words = new MutationObserver(() => {
    watch();
    later();
  });
  words.observe(row, { childList: true, subtree: true, characterData: true });
  watch();
  document.fonts?.addEventListener('loadingdone', later);
  later();
  return () => {
    cancelAnimationFrame(frame);
    sizes.disconnect();
    words.disconnect();
    document.fonts?.removeEventListener('loadingdone', later);
  };
}
