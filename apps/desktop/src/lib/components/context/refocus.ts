// After a click in a detail of the Context panel changed what it offers (context-tools.md 2.11): the
// button that was pressed may be gone ("Turn off here" becomes "Turn on here") and the item's row
// may have moved (things that are off go last), which takes the focus from the page. It goes to
// the first of the detail's controls that is there, else to the item's row, unless the user put it
// somewhere else meanwhile.

import { tick } from 'svelte';

/** Moves the focus to the first of `controls` in the detail of `key`, else to its row, when it was lost. */
export async function refocus(key: string, controls: readonly string[]): Promise<void> {
  await tick();
  const now = document.activeElement;
  if (now && now !== document.body) return;
  const item = CSS.escape(key);
  for (const control of controls) {
    const target = document.querySelector<HTMLElement>(`[data-detail="${item}"] ${control}`);
    if (target) {
      target.focus();
      return;
    }
  }
  document.querySelector<HTMLElement>(`[data-item="${item}"]`)?.focus();
}
