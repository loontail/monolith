// The right panel opens or closes beside a chat (shell/RightPanel.svelte, in the row of islands):
// the chat's island changes its width at once, and its centred column (the transcript's rows, what
// the dock holds, the head's row) would jump sideways by half the panel's width in one frame, the eye
// losing its place in what it read. Each part of the column glides there instead, all of them from
// the same frame: drawn where it stood, it moves to its new place by a translate the compositor runs,
// over the panel's time (`--motion-panel`, coming to rest), and stands there as it is laid out once it
// ended. A part is read again whenever its island or its parent changes its size, so it moves with
// the island even where its parent keeps its size (the head's row, whose padding takes the change).
// Only a move the panel made glides: the window resized or an edge dragged move it at once, a glide
// under way going on from there. A part in a view kept behind another tab is not read while the view
// is hidden (reading would lay it out); shown again, it stands where it is laid out, whatever moved
// while it was hidden. For a user who prefers less motion, at once.
//
// What paints the panes' frost never glides: lib/frost.ts places it by its box on the window, which a
// translate under way would carry off the frame's drawing. A part that glides is what stands on it,
// and it says so as its glide ends or stops (`FROST_SETTLE`), for the frost of anything in it to be
// placed again.

import { FROST_SETTLE } from '@monolith/design-system/frost';
import { EASE, panelMs } from '@monolith/design-system/motion';

/** How soon after the panel moved a column's new place counts as the panel's move, ms. */
export const PANEL_MOVE_MS = 400;

/** The panel's last move: when, and how many there were. */
let moved = { at: Number.NEGATIVE_INFINITY, n: 0 };

/** The right panel opened or closed in the row of islands: what moves the columns next glides. */
export function panelMoved(now = performance.now()): void {
  moved = { at: now, n: moved.n + 1 };
}

/** The view a part is in (shell/CenterArea.svelte), kept behind another tab while it is `inert`. */
const VIEW = '[data-tab-view]';

/** The x of the translate `el` is drawn at now (a glide under way), px. */
function shiftOf(el: HTMLElement): number {
  const translate = getComputedStyle(el).translate;
  return translate === 'none' ? 0 : Number.parseFloat(translate) || 0;
}

/**
 * A part of a chat's centred column, laid out in its island: glides to its new place when the panel
 * moves it (`{@attach glide}`). Never what paints the frost. Returns what stops it.
 */
export function glide(el: HTMLElement): () => void {
  const parent = el.parentElement;
  if (!parent || typeof ResizeObserver === 'undefined' || typeof el.animate !== 'function') return () => {};
  const island = el.closest('[data-island]');
  const view = el.closest(VIEW);
  /** Where it was laid out when it was last read, px from the window's left; null: not since it showed. */
  let left: number | null = null;
  let seen = moved.n;
  let running: Animation | null = null;

  /** Its glide ended or stopped: the frost of what it holds is placed again. */
  const settled = () => el.dispatchEvent(new Event(FROST_SETTLE, { bubbles: true }));
  function stop(): void {
    if (running === null) return;
    running.cancel();
    running = null;
    settled();
  }

  // Its island or its parent changed its size: laid out anew, read here before the frame is drawn.
  const sizes = new ResizeObserver(() => {
    const shift = shiftOf(el);
    const now = el.getBoundingClientRect().left - shift;
    const was = left;
    left = now;
    const panels = moved.n !== seen && performance.now() - moved.at < PANEL_MOVE_MS;
    seen = moved.n;
    // Not the panel's: it stands where it is laid out, at once, a glide under way going on from there.
    if (!panels || was === null) return;
    const from = was + shift - now;
    const ms = panelMs();
    if (Math.abs(from) < 1 || ms === 0) {
      stop();
      return;
    }
    running?.cancel();
    const own = el.animate([{ translate: `${from}px 0` }, { translate: '0 0' }], {
      duration: ms,
      easing: EASE,
    });
    running = own;
    own.onfinish = () => {
      if (running !== own) return;
      running = null;
      settled();
    };
  });

  /** Reads it from its next layout on: its first look is where it stands, nothing to glide from. */
  function watch(): void {
    left = null;
    seen = moved.n;
    sizes.observe(parent as Element);
    if (island !== null && island !== parent) sizes.observe(island);
  }
  /** Hidden: not read, and no glide goes on out of sight. */
  function unwatch(): void {
    sizes.disconnect();
    stop();
    left = null;
  }

  let hidden = view?.hasAttribute('inert') ?? false;
  const shows =
    view === null || typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver(() => {
          const now = view.hasAttribute('inert');
          if (now === hidden) return;
          hidden = now;
          if (hidden) unwatch();
          else watch();
        });
  shows?.observe(view as Element, { attributes: true, attributeFilter: ['inert'] });
  if (!hidden) watch();
  return () => {
    shows?.disconnect();
    sizes.disconnect();
    running?.cancel();
    running = null;
  };
}

/** `glide` on what `selector` finds in the element (a column a child component draws). */
export const glideIn =
  (selector: string) =>
  (el: HTMLElement): (() => void) | undefined => {
    const column = el.querySelector<HTMLElement>(selector);
    return column ? glide(column) : undefined;
  };
