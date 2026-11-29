// How a switch looks: the control (`Switch`) and the one a menu's row draws (`SwitchMark`), whose row
// is the control.

import { cn } from '$lib/utils';

/** The track, 34 x 20, filled while it is on. */
export function switchTrack(on: boolean): string {
  return cn(
    'relative inline-block h-5 w-[34px] shrink-0 rounded-full border border-transparent transition-colors',
    'forced-colors:border-edge forced-colors:bg-ground',
    on ? 'bg-primary forced-colors:border-[Highlight] forced-colors:bg-[Highlight]' : 'bg-edge',
  );
}

/** The thumb, at the right while it is on. */
export function switchThumb(on: boolean): string {
  return cn(
    'absolute top-px left-px grid size-4 place-items-center rounded-full transition-transform',
    on ? 'translate-x-3.5 bg-on-primary forced-colors:bg-[HighlightText]' : 'bg-ground forced-colors:bg-fg',
  );
}
