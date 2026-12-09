// Where something stands in the `Handover`s around it: in the view on screen (`shown`), in the one
// on screen that is about to give way (`going`), in that one once it gave way to the spinner, unseen
// where it stands (`hidden`), or in the one made unseen behind it until it has something to show
// (`coming`). What acts on the page by itself asks first: a frame over the centre stays out of sight
// in a view that is unseen, an editor takes the focus once its view is on screen.

import { getContext, setContext } from 'svelte';

export type HandoverState = 'shown' | 'going' | 'hidden' | 'coming';

/** The ones out of sight: a frame over the centre is veiled in them. */
export const unseen = (state: HandoverState): boolean => state === 'hidden' || state === 'coming';

/** From on screen to out of sight: what stands around a view, and the view's own, the further one. */
const ORDER: readonly HandoverState[] = ['shown', 'going', 'hidden', 'coming'];

export interface HandoverPlace {
  readonly state: HandoverState;
}

const KEY = Symbol('handover');
const SHOWN: HandoverPlace = { state: 'shown' };

/** The place of what is made here: `shown` outside any Handover. Reactive. */
export function handoverPlace(): HandoverPlace {
  return getContext<HandoverPlace | undefined>(KEY) ?? SHOWN;
}

/**
 * In a Handover's view, its state as `own` gives it, under the views around it: a view that comes is
 * unseen whatever stands around it, one that gave way too, and one on screen is where the view
 * around it is.
 */
export function setHandoverPlace(own: () => HandoverState): void {
  const around = handoverPlace();
  setContext<HandoverPlace>(KEY, {
    get state() {
      const mine = own();
      const outer = around.state;
      return ORDER.indexOf(mine) >= ORDER.indexOf(outer) ? mine : outer;
    },
  });
}
