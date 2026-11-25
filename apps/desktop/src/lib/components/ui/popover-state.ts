// What the parts of one popover share.

import { getContext, setContext } from 'svelte';

export interface PopoverState {
  close(): void;
  /** What had the focus before it opened. */
  readonly back: readonly HTMLElement[];
}

const KEY = Symbol('popover');

export function setPopover(popover: PopoverState): void {
  setContext(KEY, popover);
}

export function popoverOf(): PopoverState {
  const popover = getContext<PopoverState | undefined>(KEY);
  if (!popover) throw new Error('Popover.Content stands outside Popover.Root.');
  return popover;
}
