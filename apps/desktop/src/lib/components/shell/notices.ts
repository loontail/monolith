// Where the notices stand while the side bar is hidden (docs/design/redesign/shell.md 2.15): at the
// foot of the centre on the left, over the terminal panel and over what must never be covered: the
// composer, a commit button. What must not be covered carries `data-keep-clear`.

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** From the window's left edge and from what they stand on. */
export const NOTICE_EDGE = 12;
export const NOTICE_WIDTH = 320;

/** How far over the window's foot a stack of `height` stands, so that it covers none of `keep`. */
export function noticeBottom(
  stack: { left: number; width: number; height: number },
  viewport: number,
  keep: readonly Box[],
): number {
  const beside = keep.filter((box) => box.left < stack.left + stack.width && box.right > stack.left);
  let bottom = NOTICE_EDGE;
  for (;;) {
    const top = viewport - bottom - stack.height;
    const foot = viewport - bottom;
    // Every step stands on another box, higher up.
    const over = beside.filter((box) => box.top < foot && box.bottom > top);
    if (over.length === 0) return bottom;
    bottom = viewport - Math.min(...over.map((box) => box.top)) + NOTICE_EDGE;
    // No room over them: it stays at the foot.
    if (bottom + stack.height > viewport) return NOTICE_EDGE;
  }
}

/** What must not be covered now: what shows, and is not in a view behind another. */
export function keepClear(): Box[] {
  return [...document.querySelectorAll<HTMLElement>('[data-keep-clear]')]
    .filter((el) => !el.closest('[inert]'))
    .map((el) => el.getBoundingClientRect())
    .filter((box) => box.width > 0 && box.height > 0);
}
