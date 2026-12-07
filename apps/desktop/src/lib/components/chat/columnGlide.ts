// The right panel opens or closes beside a chat (shell/RightPanel.svelte, in the row of islands):
// the chat's island changes its width at once, and its centred column (the transcript's rows, the
// dock, the head's row) would jump sideways by half the panel's width in one frame, the eye losing
// its place in what it read. Each column glides there instead: drawn where it stood, it moves to its
// new place by a translate the compositor runs, over the panel's time (`--motion-panel`, coming to
// rest), and stands there as it is laid out once it ended. Only a move the panel made glides: the
// window resized, an edge dragged, a view shown again follow at once. For a user who prefers less
// motion, at once.

import { EASE, panelMs } from '$lib/motion';

/** How soon after the panel moved a column's new place counts as the panel's move, ms. */
export const PANEL_MOVE_MS = 400;

/** The panel's last move: when, and how many there were. */
let moved = { at: Number.NEGATIVE_INFINITY, n: 0 };

/** The right panel opened or closed in the row of islands: what moves the columns next glides. */
export function panelMoved(now = performance.now()): void {
  moved = { at: now, n: moved.n + 1 };
}

/** The x of the translate `el` is drawn at now (a glide under way), px. */
function shiftOf(el: HTMLElement): number {
  const translate = getComputedStyle(el).translate;
  return translate === 'none' ? 0 : Number.parseFloat(translate) || 0;
}

/**
 * A centred column of a chat, laid out in its parent: glides to its new place when the panel moves
 * it (`{@attach glide}`). Returns what stops it.
 */
export function glide(el: HTMLElement): () => void {
  const box = el.parentElement;
  if (!box || typeof ResizeObserver === 'undefined' || typeof el.animate !== 'function') return () => {};
  /** Where it was laid out the last time its parent changed, px from the window's left. */
  let left: number | null = null;
  let seen = moved.n;
  let running: Animation | null = null;
  // Its parent changed its size: laid out anew, read here before the frame is drawn.
  const sizes = new ResizeObserver(() => {
    const shift = shiftOf(el);
    const now = el.getBoundingClientRect().left - shift;
    const was = left;
    left = now;
    const panels = moved.n !== seen && performance.now() - moved.at < PANEL_MOVE_MS;
    seen = moved.n;
    if (!panels || was === null || el.closest('[data-tab-view][inert]')) {
      // Not the panel's: it stands where it is laid out, at once.
      running?.cancel();
      running = null;
      return;
    }
    const from = was + shift - now;
    const ms = panelMs();
    running?.cancel();
    running = null;
    if (Math.abs(from) < 1 || ms === 0) return;
    running = el.animate([{ translate: `${from}px 0` }, { translate: '0 0' }], {
      duration: ms,
      easing: EASE,
    });
    running.onfinish = () => (running = null);
  });
  sizes.observe(box);
  return () => {
    sizes.disconnect();
    running?.cancel();
  };
}

/** `glide` on what `selector` finds in the element (a column a child component draws). */
export const glideIn =
  (selector: string) =>
  (el: HTMLElement): (() => void) | undefined => {
    const column = el.querySelector<HTMLElement>(selector);
    return column ? glide(column) : undefined;
  };
