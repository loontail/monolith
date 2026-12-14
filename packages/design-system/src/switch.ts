// How a switch looks: the control (`Switch`) and the one a menu's row draws (`SwitchMark`), whose row
// is the control.

import { cn } from './base/utils';

/**
 * The track, 34 x 20, filled while it is on. Off, it is a control's ground in a field's calm edge:
 * the thumb in muted text on it is what is seen (4.5:1), not the edge. Under glass, off, a well sunk
 * into what it stands on (`glass-well`); on, the ink sunk in (`glass-ink-well`); its border goes.
 * Under forced colours one that cannot be moved (it, or the row it is drawn in, is off or has a
 * reason) takes the colour of what is off for its edge, and on for its fill too.
 */
export function switchTrack(on: boolean): string {
  return cn(
    'relative inline-block h-5 w-switch shrink-0 rounded-full border transition-colors motion-move',
    'forced-colors:border-edge forced-colors:bg-ground forced-colors:[&:is(:disabled,[data-why],:disabled_*,[data-why]_*)]:border-[GrayText]',
    on
      ? 'border-transparent bg-primary forced-colors:border-[Highlight] forced-colors:bg-[Highlight] forced-colors:[&:is(:disabled,[data-why],:disabled_*,[data-why]_*)]:bg-[GrayText] glass-ink-well'
      : 'border-edge bg-control glass-well',
  );
}

/**
 * The thumb, at the right while it is on, sliding there as the track fills. A spinner on it turns in the track's colour. Under glass a
 * bead (`glass-bead`) 2 px in from the track's edge: the knob's colour follows the state, so it is
 * seen off as well as on. It stands in the middle of the track's height and 2 px from its start or
 * its end, so under forced colours, where the track keeps its border, it keeps clear of that too.
 * Under forced colours, of one that cannot be moved, the ground's colour on its filled track, and off
 * the colour of what is off.
 */
export function switchThumb(on: boolean): string {
  return cn(
    'absolute inset-y-0 left-0.5 my-auto grid size-4 place-items-center rounded-full transition-[left,background-color,box-shadow] motion-move glass-bead',
    on
      ? 'left-[calc(100%---spacing(4.5))] bg-on-primary forced-colors:bg-[HighlightText] forced-colors:[:is(:disabled,[data-why])_&]:bg-[Canvas]'
      : 'bg-muted [--spinner-head:var(--control)] [--spinner-track:var(--fg-faint)] forced-colors:bg-fg forced-colors:[:is(:disabled,[data-why])_&]:bg-[GrayText]',
  );
}
