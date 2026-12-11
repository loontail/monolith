// Typing in an open menu finds a row by the start of its words. bits-ui's own takes a space for a
// press, so "claude w" would pick the first Claude account on its way to the second.

import { isHeld } from '../press';

/** After this long without a key the next one starts anew. */
const PAUSE_MS = 800;

const norm = (text: string): string => text.normalize('NFKD').toLocaleLowerCase();

/** A listener for the keys of one open menu, before its rows get them (`onkeydowncapture`). */
export function typeahead(now: () => number = () => performance.now()): (event: KeyboardEvent) => void {
  let typed = '';
  let last = Number.NEGATIVE_INFINITY;

  return (event) => {
    // A key that is held down opened the menu; it does not go on to press a row.
    if (isHeld(event)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key.length !== 1 || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
    const at = now();
    if (at - last > PAUSE_MS) typed = '';
    // A space is one of the letters of a word that was begun; else it presses the row.
    if (event.key === ' ' && typed === '') return;
    last = at;
    typed += norm(event.key);
    event.preventDefault();
    event.stopPropagation();

    const menu = event.currentTarget;
    if (!(menu instanceof HTMLElement)) return;
    const rows = [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([data-disabled])')];
    // The same letter over and over goes from one row that starts with it to the next.
    const letter = [...typed].every((c) => c === typed[0]);
    const words = letter ? (typed[0] ?? '') : typed;
    const from = rows.findIndex((row) => row === document.activeElement) + (letter ? 1 : 0);
    const inOrder = [...rows.slice(Math.max(0, from)), ...rows.slice(0, Math.max(0, from))];
    inOrder.find((row) => norm(row.textContent.trim()).startsWith(words))?.focus();
  };
}
