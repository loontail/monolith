// What Settings was opened at: a row of a page that
// may not be there yet.

/** How long a row stays marked, ms. */
const SOUGHT_MS = 1200;
/** How long a page may take to show the row, ms. */
const WAIT_MS = 3000;

/** On the row a link or Search opened Settings at, while it is marked (SettingsWindow paints it).
 * Its own name: a control under the pointer carries lib/pressLight.ts's `data-lit`. */
export const SOUGHT_ATTRIBUTE = 'data-sought';

/** What in a row of a page takes the focus. */
export const CONTROL =
  'button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), [role="radio"][tabindex="0"], a[href]';

/** `then` with the first element that matches, as soon as `root` has one. Returns the cancel. */
export function whenThere(root: HTMLElement, selector: string, then: (el: HTMLElement) => void): () => void {
  const here = root.querySelector<HTMLElement>(selector);
  if (here) {
    then(here);
    return () => undefined;
  }
  const look = new MutationObserver(() => {
    const found = root.querySelector<HTMLElement>(selector);
    if (!found) return;
    stop();
    then(found);
  });
  const timer = setTimeout(() => stop(), WAIT_MS);
  function stop(): void {
    look.disconnect();
    clearTimeout(timer);
  }
  look.observe(root, { childList: true, subtree: true });
  return stop;
}

/**
 * Scrolls to a row, gives its control the focus and marks it for a moment (`SOUGHT_ATTRIBUTE`). A
 * control that is drawn after its row (a list still being read) gets the focus when it comes, unless
 * the user went to another row meanwhile.
 */
export function light(row: HTMLElement): void {
  row.scrollIntoView({ block: 'center' });
  row.setAttribute(SOUGHT_ATTRIBUTE, '');
  setTimeout(() => row.removeAttribute(SOUGHT_ATTRIBUTE), SOUGHT_MS);
  const from = document.activeElement;
  whenThere(row, CONTROL, (control) => {
    const now = document.activeElement;
    const elsewhere = now !== from && !row.contains(now) && now?.closest('[data-setting-row]') != null;
    if (row.isConnected && !elsewhere) control.focus({ preventScroll: true });
  });
}
