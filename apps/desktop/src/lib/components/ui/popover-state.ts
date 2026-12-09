// What the parts of one popover share.

import { getContext, setContext } from 'svelte';

export interface PopoverState {
  /** It is open. */
  readonly open: boolean;
  /** Opens it (ArrowDown on what opens it). */
  show(): void;
  close(): void;
  /** What had the focus before it opened. */
  readonly back: readonly HTMLElement[];
  /** What opens it, once it is drawn: its panel hangs from where it stands without its press. */
  trigger: HTMLElement | null;
}

const KEY = Symbol('popover');

export function setPopover(popover: PopoverState): void {
  setContext(KEY, popover);
}

export function popoverOf(part: 'Content' | 'Trigger' = 'Content'): PopoverState {
  const popover = getContext<PopoverState | undefined>(KEY);
  if (!popover) throw new Error(`Popover.${part} stands outside Popover.Root.`);
  return popover;
}
