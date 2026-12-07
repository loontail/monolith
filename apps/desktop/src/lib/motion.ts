// The time things take to come, go and scroll. Svelte's
// transitions run as Web Animations, which the reduced-motion rule of styles/theme.css does not
// reach: they ask here, when they start. A timer that waits for a transition of the stylesheet takes
// its time from here too.

import { untrack } from 'svelte';
import { prefersReducedMotion } from 'svelte/motion';

/** Overlays and rows come in this time, and go in the shorter one: styles/tokens.css's
 * `--motion-enter` and `--motion-exit`. */
const IN_MS = 120;
const OUT_MS = 90;
/** What moves to its new place takes this time (`--motion-move`). */
const MOVE_MS = 180;
/** The right column comes and goes in this time (`--motion-panel`); the one that floats goes in
 * three quarters of it. */
const PANEL_MS = 240;
const PANEL_OUT_MS = 180;
/** A plate pressed goes into itself in this time and comes back in that one (`--motion-press-in`,
 * `--motion-press-out`): lib/pressLight.ts holds a press at least as long as it takes to go in, and
 * keeps the plate a layer of its own till it is back. With less motion nothing goes in. */
export const PRESS_IN_MS = 70;
export const PRESS_OUT_MS = 180;

const still = (): boolean => untrack(() => prefersReducedMotion.current);

/** How long something may take to come; not at all for a user who prefers less motion. */
export const inMs = (): number => (still() ? 0 : IN_MS);
/** The same for something that goes. */
export const outMs = (): number => (still() ? 0 : OUT_MS);
/** The same for what moves to its new place. */
export const moveMs = (): number => (still() ? 0 : MOVE_MS);
/** The same for the right column, and what moves aside as it comes or goes. */
export const panelMs = (): number => (still() ? 0 : PANEL_MS);
/** The same for the column that floats, going. */
export const panelOutMs = (): number => (still() ? 0 : PANEL_OUT_MS);

/** A CSS `cubic-bezier()` as a function of the time, 0 to 1, for Svelte's transitions. */
export function bezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const at = (a: number, b: number, s: number): number =>
    3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    // Its x grows with s: halve the span until s is where x is t.
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 30; i++) {
      const s = (lo + hi) / 2;
      if (at(x1, x2, s) < t) lo = s;
      else hi = s;
    }
    return at(y1, y2, (lo + hi) / 2);
  };
}

/** What moves into its place decelerates, what fades out goes from its first frame: tokens.css's
 * `--ease` and `--ease-exit`. */
export const ease = bezier(0.2, 0, 0, 1);
export const easeExit = bezier(0, 0, 0.2, 1);
/** `--ease` and `--ease-exit` for a Web Animation of the app's own. */
export const EASE = 'cubic-bezier(0.2, 0, 0, 1)';
export const EASE_EXIT = 'cubic-bezier(0, 0, 0.2, 1)';
/** What slides away out of sight (the panel that floats) accelerates as it goes. */
export const easeAway = bezier(0.4, 0, 1, 1);
/** How the app scrolls something into view. */
export const scrollBehavior = (): ScrollBehavior => (still() ? 'instant' : 'smooth');
