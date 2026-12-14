// A press outside a menu or popover closes it. bits-ui hears the first button of the mouse only; with
// the right one a context menu would open beside a menu that is still there.

import type { Attachment } from 'svelte/attachments';
import { overlays } from './base/overlays.svelte';

/**
 * Calls `close` when a button of the mouse other than the first is pressed outside the element, the
 * layers over it, and `keep`: what it hangs from, as a field that its rows belong to.
 */
export function otherPress(close: () => void, keep?: () => Element | null): Attachment<HTMLElement> {
  return (el) => {
    const pressed = (e: PointerEvent) => {
      const at = e.target;
      if (e.button <= 0 || !(at instanceof Node)) return;
      const floating = overlays.list.map((o) => o.el);
      const over = floating.slice(floating.indexOf(el) + 1);
      if ([el, keep?.(), ...over].some((part) => part?.contains(at))) return;
      close();
    };
    // Before what is pressed hears it, and whatever it does with it.
    el.ownerDocument.addEventListener('pointerdown', pressed, true);
    return () => el.ownerDocument.removeEventListener('pointerdown', pressed, true);
  };
}
