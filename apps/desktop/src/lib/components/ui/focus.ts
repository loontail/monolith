// Where the keyboard's focus goes when a dialog or a popover opens and closes.

const FOCUSABLE = [
  'a[href]',
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const FLOATING = '[data-overlay="menu"], [data-overlay="popover"]';

/** What the Tab key would reach in `root`, in order. */
export function focusables(root: ParentNode | null | undefined): HTMLElement[] {
  if (!root) return [];
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.tabIndex >= 0 && !el.closest('[inert], [hidden]'),
  );
}

/** The last element that had the focus outside of menus and popovers. */
let outside: HTMLElement | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => {
    if (e.target instanceof HTMLElement && !e.target.closest(FLOATING)) outside = e.target;
  });
}

/**
 * What to focus when an overlay that opens now closes: the element that has the focus, and where
 * that is a row of a menu or popover, which may be gone by then, also what had it before that.
 */
export function openers(): HTMLElement[] {
  const now = document.activeElement;
  const here = now instanceof HTMLElement && now !== document.body ? [now] : [];
  return here[0] && !here[0].closest(FLOATING) ? here : [...here, ...(outside ? [outside] : [])];
}

/**
 * The overlay `from` closes: the focus goes back to the first of `back` that is still there, unless
 * the user has put it somewhere else meanwhile.
 */
export function giveBack(from: Element | null | undefined, back: readonly HTMLElement[]): void {
  const now = document.activeElement;
  if (now && now !== document.body && !from?.contains(now)) return;
  for (const el of back) {
    // What is still there only for the end of its motion does not count.
    if (!el.isConnected || el.closest('[data-overlay][data-state="closed"]')) continue;
    el.focus({ preventScroll: true });
    if (document.activeElement === el) return;
  }
}
