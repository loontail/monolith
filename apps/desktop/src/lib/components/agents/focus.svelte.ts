// Where the keyboard's focus goes in the Agents panel when what holds it gives way: a Stop that
// stops or is gone, "Cancel this schedule" once asked, "Show all" once all is shown. A disabled or
// removed control would drop the focus to the page; it stays in the panel, so Esc and the keys go
// on working.

import { tick, untrack } from 'svelte';

/**
 * A control of one item's view that cannot be used any more, or is left out, once `usable()` turns
 * false: when it had the focus, "All agents" gets it, before the control changes. Called while a
 * component is set up; `box()` is what holds the control.
 */
export function focusBackWhenOff(usable: () => boolean, box: () => Element | null | undefined): void {
  // Before the DOM changes: the control still has the focus to give.
  $effect.pre(() => {
    if (usable()) return;
    untrack(() => {
      const el = box();
      if (!el?.contains(document.activeElement)) return;
      el.closest('[data-agent-view]')
        ?.querySelector<HTMLElement>('[data-agents-back]')
        ?.focus({ preventScroll: true });
    });
  });
}

/**
 * "Show all" is pressed and goes: once the rest is shown, the focus goes to the first of it, the
 * element at `index` of what `selector` finds in `within`.
 */
export async function focusShown(within: Element | null, selector: string, index: number): Promise<void> {
  await tick();
  within?.querySelectorAll<HTMLElement>(selector)[index]?.focus();
}
