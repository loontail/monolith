// The time things take to come, go and scroll. Svelte's
// transitions run as Web Animations, which the reduced-motion rule of styles/theme.css does not
// reach: they ask here, when they start.

import { untrack } from 'svelte';
import { prefersReducedMotion } from 'svelte/motion';

/** Overlays and rows come in this time, and go in the shorter one: styles/tokens.css's
 * `--motion-enter` and `--motion-exit`. */
const IN_MS = 180;
const OUT_MS = 120;

const still = (): boolean => untrack(() => prefersReducedMotion.current);

/** How long something may take to come; not at all for a user who prefers less motion. */
export const inMs = (): number => (still() ? 0 : IN_MS);
/** The same for something that goes. */
export const outMs = (): number => (still() ? 0 : OUT_MS);
/** How the app scrolls something into view. */
export const scrollBehavior = (): ScrollBehavior => (still() ? 'instant' : 'smooth');
