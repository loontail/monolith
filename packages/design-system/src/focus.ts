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
 * A control went with its own action and `to` stands in its place (what "Show all" opened): it takes
 * the focus, so it never falls to the page. One that takes none of its own takes it this once, until
 * it loses it.
 */
export function focusInstead(to: HTMLElement | null | undefined): void {
  if (!to?.isConnected) return;
  if (!to.hasAttribute('tabindex') && to.tabIndex < 0) {
    to.tabIndex = -1;
    to.addEventListener('blur', () => to.removeAttribute('tabindex'), { once: true });
  }
  to.focus({ preventScroll: true });
}

/**
 * A press outside an overlay closed it: the control it pressed gets the focus, as it would have
 * without the overlay's trap, which held it while the press closed the overlay. False where what was
 * pressed takes no focus.
 */
export function focusPressed(at: Node): boolean {
  const el = (at instanceof Element ? at : at.parentElement)?.closest<HTMLElement>(FOCUSABLE);
  if (!el?.isConnected || el.closest('[inert], [hidden]')) return false;
  el.focus({ preventScroll: true });
  return document.activeElement === el;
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
