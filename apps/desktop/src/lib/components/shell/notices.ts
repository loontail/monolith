// Where the notices stand while the side bar is hidden or a
// dialog is open: at the window's foot on the left, over the terminal panel and clear of what must
// never be covered: the composer, a commit's message and button (`keepsClear`), and over a dialog
// the dialog. Their stack never grows past the window; what does not fit scrolls. Where not even a
// card has room beside a dialog they wait for it to close; beside the rest they stand at the foot.

import type { Attachment } from 'svelte/attachments';
import { SvelteSet } from 'svelte/reactivity';
import { ISLAND_GAP } from '@monolith/design-system/islands';

/** What is marked, as it is on the page: the stack looks again when one comes or goes. */
const marked = new SvelteSet<HTMLElement>();

/** Marks what the notices never cover, where it is drawn: `{@attach keepsClear}`. */
export const keepsClear = ((element: HTMLElement) => {
  marked.add(element);
  return () => {
    marked.delete(element);
  };
}) satisfies Attachment<HTMLElement>;

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** From what they stand on and from what is over them. */
export const NOTICE_EDGE = 12;
/**
 * From the window's foot: 8 px into the island they stand over, whose foot is the frame's gap over
 * the window's, so their rim stands clear of the island's.
 */
export const NOTICE_FOOT = ISLAND_GAP + 8;
export const NOTICE_WIDTH = 320;
/** The least room a stack takes where all of it does not fit: one card of one line. */
export const NOTICE_ROOM = 46;

export interface NoticePlace {
  /** How far over the window's foot it stands, px. */
  readonly bottom: number;
  /** How tall it may be; it scrolls past that, px. */
  readonly max: number;
}

/**
 * Where a stack of `height` stands in a window `viewport` px high, under nothing above `ceiling`,
 * so that it covers none of `keep`: the lowest place where all of it fits; else the tallest one
 * where a card does, and it scrolls there. Null where not even a card fits beside them.
 */
export function noticePlace(
  stack: { left: number; width: number; height: number },
  viewport: number,
  ceiling: number,
  keep: readonly Box[],
): NoticePlace | null {
  interface Span {
    top: number;
    bottom: number;
  }
  const foot = viewport - NOTICE_FOOT;
  const size = (span: Span) => span.bottom - span.top;
  // What stands beside it, with the gap it keeps to that, from the top down.
  const taken: Span[] = keep
    .filter((box) => box.left < stack.left + stack.width && box.right > stack.left)
    .map((box) => ({
      top: Math.max(ceiling, box.top - NOTICE_EDGE),
      bottom: Math.min(foot, box.bottom + NOTICE_EDGE),
    }))
    .filter((span) => size(span) > 0)
    .sort((a, b) => a.top - b.top);
  // The rooms between them, from the foot up.
  const rooms: Span[] = [];
  let top = ceiling;
  for (const span of taken) {
    if (span.top > top) rooms.push({ top, bottom: span.top });
    top = Math.max(top, span.bottom);
  }
  if (foot > top) rooms.push({ top, bottom: foot });
  rooms.reverse();
  let room = rooms.find((r) => size(r) >= stack.height);
  if (!room) for (const r of rooms) if (size(r) >= NOTICE_ROOM && (!room || size(r) > size(room))) room = r;
  // On whole pixels: what it keeps clear of may stand between them, its cards' rims never do.
  return room ? { bottom: Math.round(viewport - room.bottom), max: Math.floor(size(room)) } : null;
}

/** All the window has under `ceiling`: where nothing beside what must not be covered has room. */
export const wholeFoot = (viewport: number, ceiling: number): NoticePlace => ({
  bottom: NOTICE_FOOT,
  max: Math.max(NOTICE_ROOM, viewport - NOTICE_FOOT - ceiling),
});

/** The dialog that is open on top of the others, without one that is on its way out. */
export function openDialog(): HTMLElement | null {
  const open = document.querySelectorAll<HTMLElement>(
    '[data-overlay="dialog"]:not([data-state="closed"]) [aria-modal="true"]:not([data-state="closed"])',
  );
  return open[open.length - 1] ?? null;
}

/**
 * What must not be covered now: over a dialog the dialog, since what is behind it does not act;
 * else what is marked and is not in a view behind another. Read in an effect, it runs again when a
 * marked one comes or goes.
 */
function kept(): HTMLElement[] {
  const shown = [...marked].filter((el) => !el.closest('[inert]'));
  const dialog = openDialog();
  return dialog ? [dialog] : shown;
}

export function keepClear(): Box[] {
  return kept()
    .map((el) => el.getBoundingClientRect())
    .filter((box) => box.width > 0 && box.height > 0);
}

/**
 * What moves what must not be covered: each of them and what holds it, up to the page's body. Each
 * stands at the foot of what holds it (a dialog in the middle of the window), so it moves only when
 * a size of its own or of what holds it changes; the window's own size is `resize`.
 */
export function whatMoves(): Set<Element> {
  const found = new Set<Element>();
  for (const el of kept())
    for (let at: Element | null = el; at && at !== document.body; at = at.parentElement) {
      if (found.has(at)) break;
      found.add(at);
    }
  return found;
}
