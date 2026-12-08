// What a row shows over its end only under the pointer and the keys (a changed file's actions, a
// step's figures, a thought's time and Copy, an account's letter, a tile's ⋯) stands over its words,
// which fade out before it (`fade-under`, a tile's own fade): a mask. A mask draws what it covers in
// a layer of its own, its text without the screen's subpixel smoothing, so a row whose words end
// before the fade starts keeps them as they are: while the pointer or the keys are on the row, the
// element that fades carries `data-over-clear` where they do, and its fade waits for that mark to be
// absent (`not-data-over-clear:` before the row's variants). The page is read as they come (what
// stands over the end shows then; nothing in the row moves as it does) and again, while they stay,
// as the row's parts change their size or words; the mark goes with them. Nothing is read at rest:
// a row kept unseen is never laid out for this, and a row not read yet fades as it always did.

import type { Attachment } from 'svelte/attachments';

/** On the element that fades, while its words end before its fade starts. */
export const OVER_CLEAR = 'data-over-clear';
/**
 * How far before what stands over the end the words start to fade, px: `fade-under` and a tile's
 * fade clear them 4 px before it, from 20.
 */
export const FADE_PX = 20;

/** What fades in a row, and how far its words may reach. */
export interface Over {
  /** The element that fades: it carries the mark. */
  mark: HTMLElement;
  /** Whose words are read: the marked element's by default. */
  words?: Element;
  /** How far right its words may paint and stay whole, client px. */
  limit: number;
  /** Only what paints below this counts, client px (a thought's last line); all of it by default. */
  below?: number;
  /** What stands over the end: its size is watched while the row is pointed at or has the keys. */
  over?: Element | null;
}

/** A part that paints nothing where it stands: unseen, or clipped away whole (read out only). */
function unseen(style: CSSStyleDeclaration): boolean {
  return (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    style.opacity === '0' ||
    (style.clipPath !== '' && style.clipPath !== 'none')
  );
}

/** A colour with nothing to show: none, or one whose alpha is 0. */
const clear = (color: string): boolean =>
  color === '' || color === 'transparent' || /[,/]\s*0(?:\.0+)?\)$/u.test(color);

const SIDES = ['Top', 'Right', 'Bottom', 'Left'] as const;

/** It paints a box of its own: a ground, a border, a picture. */
function boxed(el: Element, style: CSSStyleDeclaration): boolean {
  if (!(el instanceof HTMLElement) || ['IMG', 'CANVAS', 'VIDEO'].includes(el.tagName)) return true;
  if ((style.backgroundImage !== '' && style.backgroundImage !== 'none') || !clear(style.backgroundColor))
    return true;
  return SIDES.some(
    (side) =>
      Number.parseFloat(style[`border${side}Width`]) > 0 &&
      !['', 'none', 'hidden'].includes(style[`border${side}Style`]),
  );
}

/**
 * Whether what `words` holds paints right of `limit` (client px), counting only what paints below
 * `below`: its text, as far as what clips it lets it show; a cut text's ellipsis, at its box's end
 * (`CutText`'s `data-cut`); and what paints a box of its own (code's ground, a picture, a table's
 * lines). What is unseen or clipped away whole (a cut text's hidden part, words read out only) is not.
 */
export function paintsPast(words: Element, limit: number, below = -Infinity): boolean {
  const range = document.createRange();
  const past = (rect: DOMRectReadOnly, clip: number): boolean =>
    rect.width > 0 && rect.bottom > below + 0.5 && Math.min(rect.right, clip) > limit;
  const walk = (el: Element, clip: number): boolean => {
    const style = getComputedStyle(el);
    if (unseen(style)) return false;
    const box = el.getBoundingClientRect();
    // Above what counts, and what it holds with it (an element of no box of its own holds more).
    if (style.display !== 'contents' && box.bottom <= below + 0.5) return false;
    if (el.hasAttribute('data-cut')) return past(box, clip);
    if (boxed(el, style) && [...el.getClientRects()].some((rect) => past(rect, clip))) return true;
    // A picture's or a drawing's inside is its box.
    if (!(el instanceof HTMLElement)) return false;
    const inside = style.overflowX === 'visible' || style.overflowX === '' ? clip : Math.min(clip, box.right);
    for (const node of el.childNodes) {
      if (node instanceof Element) {
        if (walk(node, inside)) return true;
      } else if (node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim()) {
        range.selectNodeContents(node);
        if ([...range.getClientRects()].some((rect) => past(rect, inside))) return true;
      }
    }
    return false;
  };
  return walk(words, Infinity);
}

/**
 * On a row whose words fade under what it shows over its end. `find` says what fades and how far its
 * words may reach (null: nothing stands over it now); it is asked as the pointer or the keys come to
 * the row, and while they stay, as the row's parts change their size or words. `held`: the row shows
 * what stands over its end on its own too (its menu is open), and the mark stays while it does.
 */
export function fadeUnder(
  find: (row: HTMLElement) => Over | null,
  held: () => boolean = () => false,
): Attachment<HTMLElement> {
  return (row) => {
    let pointer = false;
    let keys = false;
    let marked: HTMLElement | null = null;
    let sizes: ResizeObserver | null = null;
    let changes: MutationObserver | null = null;
    const watched = new Set<Element>();
    const watch = (el: Element | null | undefined): void => {
      if (!el || !sizes || watched.has(el)) return;
      watched.add(el);
      sizes.observe(el);
    };

    const look = (): void => {
      const at = find(row);
      if (!at) return;
      if (marked && marked !== at.mark) marked.removeAttribute(OVER_CLEAR);
      marked = at.mark;
      at.mark.toggleAttribute(OVER_CLEAR, !paintsPast(at.words ?? at.mark, at.limit, at.below));
      watch(at.mark);
      watch(at.words);
      watch(at.over);
    };

    const come = (): void => {
      if (sizes || changes) return;
      sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look);
      changes = typeof MutationObserver === 'undefined' ? null : new MutationObserver(look);
      changes?.observe(row, { childList: true, characterData: true, subtree: true });
      look();
    };
    const go = (): void => {
      if (pointer || keys || held()) return;
      sizes?.disconnect();
      changes?.disconnect();
      sizes = changes = null;
      watched.clear();
      marked?.removeAttribute(OVER_CLEAR);
      marked = null;
    };

    const enter = (): void => {
      pointer = true;
      come();
    };
    const leave = (): void => {
      pointer = false;
      go();
    };
    const focusIn = (): void => {
      keys = true;
      come();
    };
    const focusOut = (event: FocusEvent): void => {
      keys = event.relatedTarget instanceof Node && row.contains(event.relatedTarget);
      go();
    };
    // A row drawn again under a pointer that stands still hears it move.
    const move = (): void => {
      if (!pointer) enter();
    };
    row.addEventListener('pointerenter', enter);
    row.addEventListener('pointermove', move);
    row.addEventListener('pointerleave', leave);
    row.addEventListener('focusin', focusIn);
    row.addEventListener('focusout', focusOut);
    return () => {
      row.removeEventListener('pointerenter', enter);
      row.removeEventListener('pointermove', move);
      row.removeEventListener('pointerleave', leave);
      row.removeEventListener('focusin', focusIn);
      row.removeEventListener('focusout', focusOut);
      pointer = keys = false;
      sizes?.disconnect();
      changes?.disconnect();
      marked?.removeAttribute(OVER_CLEAR);
    };
  };
}
