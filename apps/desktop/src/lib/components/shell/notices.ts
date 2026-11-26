// Where the notices stand (docs/design/redesign/shell.md 2.15) while the side bar is hidden or a
// dialog is open: at the window's foot on the left, over the terminal panel and clear of what must
// never be covered: the composer, a commit's message and button (`data-keep-clear`), and over a
// dialog the dialog. Their stack never grows past the window; what does not fit scrolls. Where not
// even a card has room beside a dialog they wait for it to close; beside the rest they stand at the
// foot.

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** From the window's left edge, from what they stand on and from what is over them. */
export const NOTICE_EDGE = 12;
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
  const foot = viewport - NOTICE_EDGE;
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
  return room ? { bottom: viewport - room.bottom, max: size(room) } : null;
}

/** All the window has under `ceiling`: where nothing beside what must not be covered has room. */
export const wholeFoot = (viewport: number, ceiling: number): NoticePlace => ({
  bottom: NOTICE_EDGE,
  max: Math.max(NOTICE_ROOM, viewport - NOTICE_EDGE - ceiling),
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
 * else what shows and is not in a view behind another.
 */
export function keepClear(): Box[] {
  const dialog = openDialog();
  const boxes = dialog
    ? [dialog]
    : [...document.querySelectorAll<HTMLElement>('[data-keep-clear]')].filter((el) => !el.closest('[inert]'));
  return boxes.map((el) => el.getBoundingClientRect()).filter((box) => box.width > 0 && box.height > 0);
}
