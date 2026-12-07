// What moved the focus last: the keys or the pointer. The ring of a focus is drawn only while the
// keys moved it (theme.css, `:root[data-keys]`). Chromium matches `:focus-visible` in more places
// than that: on what a script focuses after a click (a dialog's first button, a menu's row, the
// button a closing menu gives the focus back to), and on a box that was clicked and then heard a
// key (Ctrl+C in the transcript). None of those shows a ring here.

/** The attribute on the root while the keys move the focus. */
export const KEYS_ATTRIBUTE = 'data-keys';

/** The keys that move the focus. With Ctrl, Alt or the Windows key they are the app's shortcuts. */
const MOVES = new Set([
  'Tab',
  'F6',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

/** Tab and F6 leave a field; the other keys move its caret. */
const LEAVE_FIELD = new Set(['Tab', 'F6']);

/** How long after such a key a focus that comes is still its doing: a list may focus its next row
 * once it has drawn it. */
export const AFTER_KEY_MS = 300;

/** A field, or an editor's text: there the arrows move the caret. */
const typedIn = (el: Element | null): boolean =>
  (el?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], .cm-content') ??
    null) !== null;

/**
 * A key that `followModality` does not count moved the focus (Esc out of a field or back to a list, an
 * arrow from a field into its list): its ring shows where it went, after a click there too. Called
 * before the focus moves.
 */
export function keysMoveFocus(root: HTMLElement = document.documentElement): void {
  root.toggleAttribute(KEYS_ATTRIBUTE, true);
}

/** Whether the key may move the focus from where it is: in a field only Tab and F6 do. */
export function movesFocus(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.altKey || event.metaKey || !MOVES.has(event.key)) return false;
  const at = event.target instanceof Element ? event.target : null;
  return LEAVE_FIELD.has(event.key) || !typedIn(at);
}

/**
 * Follows the keys and the pointer on `root`'s document, and marks `root` while the keys move the
 * focus: a key that moves it, and the focus it moves, or the cursor of a list that keeps the focus
 * itself (`aria-activedescendant`). A press of the pointer ends it. Returns the stop.
 */
export function followModality(root: HTMLElement = document.documentElement): () => void {
  const doc = root.ownerDocument;
  let keyAt = Number.NEGATIVE_INFINITY;

  const keys = (on: boolean) => root.toggleAttribute(KEYS_ATTRIBUTE, on);

  const onkeydown = (event: KeyboardEvent) => {
    if (!movesFocus(event)) return;
    keyAt = performance.now();
    // A list whose rows are its cursor: the focus stays, the cursor moves.
    const at = event.target instanceof Element ? event.target : null;
    if (at?.hasAttribute('aria-activedescendant') && !typedIn(at)) keys(true);
  };
  const onfocusin = () => {
    if (performance.now() - keyAt <= AFTER_KEY_MS) keys(true);
  };
  const onpointerdown = () => {
    keyAt = Number.NEGATIVE_INFINITY;
    keys(false);
  };

  doc.addEventListener('keydown', onkeydown, true);
  doc.addEventListener('focusin', onfocusin, true);
  doc.addEventListener('pointerdown', onpointerdown, true);
  return () => {
    doc.removeEventListener('keydown', onkeydown, true);
    doc.removeEventListener('focusin', onfocusin, true);
    doc.removeEventListener('pointerdown', onpointerdown, true);
    keys(false);
  };
}
