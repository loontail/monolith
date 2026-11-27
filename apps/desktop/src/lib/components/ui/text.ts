// Text that may not fit.

import type { Action } from 'svelte/action';

/** The element shows less than it holds. */
function isCut(el: HTMLElement): boolean {
  return el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 1;
}

/**
 * Gives an element its whole text as the native tooltip, only while it is cut (design-system.md 2.1
 * rule 9): `use:fullText`, or `use:fullText={whole}` where the element holds other words than those.
 * Words that say more than the element holds whether it is cut or not are a `Tip`; while an element
 * has one, that is its only tooltip.
 */
export const fullText: Action<HTMLElement, string | undefined> = (node, whole) => {
  let text = whole;
  const look = () => {
    if (isCut(node) && !node.dataset.tip) node.title = text ?? node.textContent.trim();
    else node.removeAttribute('title');
  };
  node.addEventListener('pointerenter', look);
  return {
    update(next) {
      text = next;
    },
    destroy() {
      node.removeEventListener('pointerenter', look);
    },
  };
};
