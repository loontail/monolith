// What chooses as the pointer presses it, as a tab, a list's row and a tree's row do on the desktop:
// the primary button of a mouse or a pen, with no key held, chooses the moment it goes down, and the
// click that ends that press is the same choice, which does nothing more. A key's click (Enter,
// Space: a click of no count), a touch, a press with a key held (Ctrl, Shift, Alt, the command key)
// and a press on a control of its own inside the row (a tab's close mark, a row's button, a field)
// choose on the click, as any button does. What opens a list or a popover opens or closes on the
// press the same way, as a menu's button does (bits-ui's), and ArrowDown opens it.
//
// The press that chooses is its own: the platform does not move the focus after the choice
// (`preventDefault`), which would take it back from where the choice put it (a chat's composer, a
// file's text). The row of a list whose keys move the focus along it (a tab, an option, a tree's row,
// a grid's row) takes the focus first, as the press would have given it, and so does a row that asks
// to (`pressPick`'s `focus`: a place of the side bar, which keeps it unless what it opens takes it);
// another button leaves the focus where it is, for what it opens to place. What opens a popover
// takes it before the popover opens, so the popover gives it back there.

/** What inside a row is a control of its own: a press there is that control's, not the row's. */
const INNER =
  'button, a[href], input, select, textarea, [contenteditable="true"], [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="menuitem"], [data-press]';
/** The rows of a list whose keys move the focus along them. */
const ITEM = '[role="tab"], [role="option"], [role="treeitem"], [role="row"]';
/** What cannot be used now. */
const OFF = ':disabled, [aria-disabled="true"], [data-why]';

/**
 * Whether `event`, a press on `el`, chooses at once: the primary button of a mouse or a pen, no key
 * held, on `el` itself and not on a control inside it, `el` usable.
 */
export function choosesOnPress(event: PointerEvent, el: Element): boolean {
  if (event.button !== 0 || (event.pointerType !== 'mouse' && event.pointerType !== 'pen')) return false;
  if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return false;
  if (el.matches(OFF) || el.closest('[inert]') !== null) return false;
  const at = event.target instanceof Element ? event.target : null;
  const inner = at?.closest(INNER) ?? null;
  return inner === null || inner === el || !el.contains(inner);
}

/** What the press under way chose or opened: the click that ends it is the same choice. */
let chosen: Element | null = null;

// Every press starts with nothing chosen, before anything hears it: a press whose click went
// elsewhere leaves nothing for a later click to be taken for.
if (typeof document !== 'undefined')
  document.addEventListener('pointerdown', () => (chosen = null), { capture: true, passive: true });

/**
 * `event`, a press on `el`, chose it: the focus stays the choice's (a list's row takes it first, and
 * `el` with `focus`).
 */
export function choseOnPress(event: PointerEvent, el: HTMLElement, focus = false): void {
  event.preventDefault();
  if (focus || el.matches(ITEM)) el.focus({ preventScroll: true });
  chosen = el;
}

/** The click `event` on `el` ends a press that chose it already. */
export function sameChoice(event: MouseEvent, el: Element): boolean {
  const same = event.detail > 0 && chosen === el;
  chosen = null;
  return same;
}

/**
 * A row's handlers: `act` as the press chooses the row, and on a click that no press chose before.
 * With `focus` the row takes the focus as the press chooses it, as a button takes it from a press of
 * the platform's, before `act`, which may place it elsewhere.
 */
export function pressPick(
  act: (event: MouseEvent) => void,
  focus = false,
): {
  onpointerdown: (event: PointerEvent) => void;
  onclick: (event: MouseEvent) => void;
} {
  return {
    onpointerdown(event) {
      const el = event.currentTarget;
      if (!(el instanceof HTMLElement) || !choosesOnPress(event, el)) return;
      choseOnPress(event, el, focus);
      act(event);
    },
    onclick(event) {
      if (event.currentTarget instanceof Element && sameChoice(event, event.currentTarget)) return;
      act(event);
    },
  };
}

/** ArrowDown alone: it opens a list or a popover, as it opens a menu. */
export const opensByKey = (event: KeyboardEvent): boolean =>
  event.key === 'ArrowDown' && !(event.ctrlKey || event.altKey || event.metaKey || event.shiftKey);

/**
 * The press of what opens a list or a popover (`toggle`; `open()` says whether it is open): it opens
 * or closes it as it goes down. Opening, it gives the focus to what opens it first, as the press would
 * have given it to a button, so that the popover gives it back there when it closes, on every
 * platform; nothing moves it after that. False where the press is no such press: its click does it.
 */
export function pressToggles(event: PointerEvent, toggle: () => void, open: () => boolean): boolean {
  const el = event.currentTarget;
  if (!(el instanceof HTMLElement) || !choosesOnPress(event, el)) return false;
  event.preventDefault();
  if (!open()) el.focus({ preventScroll: true });
  toggle();
  chosen = el;
  return true;
}

/**
 * What opens a list or a popover: `toggle` as the press goes down (`pressToggles`), and on a click
 * that no press began (the keys, a touch); ArrowDown opens it where `open()` says it is not.
 */
export function pressOpen(
  toggle: () => void,
  open: () => boolean,
): {
  onpointerdown: (event: PointerEvent) => void;
  onclick: (event: MouseEvent) => void;
  onkeydown: (event: KeyboardEvent) => void;
} {
  return {
    onpointerdown(event) {
      pressToggles(event, toggle, open);
    },
    onclick(event) {
      if (event.currentTarget instanceof Element && sameChoice(event, event.currentTarget)) return;
      toggle();
    },
    onkeydown(event) {
      if (!opensByKey(event) || open()) return;
      event.preventDefault();
      toggle();
    },
  };
}
