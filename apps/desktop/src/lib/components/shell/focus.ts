// Where the keyboard goes after Search, a row of the side bar or a key opened something
// (docs/design/redesign/shell.md 2.9): into the tab it opened, once that shows and no dialog is
// over it.

import { modalOpen } from '$lib/keys/modal';
import type { TabKind } from '$lib/layout/strip';
import { layout } from '$lib/stores';

/**
 * What takes the keys in a view of this kind; in the others the tab in the strip takes the focus. A
 * chat's composer, the card that waits in its place (it is read, no key answers it), or the one
 * button of the bar there when the chat takes no message (archived, its folder gone).
 */
const KEYS: Partial<Record<TabKind, string>> = {
  chat: '[data-composer] textarea, [data-dock] [data-decision], [data-dock] [data-bar] button',
  new: '[data-composer] textarea',
  file: '.cm-content',
};
/** How often it looks, and how often at most: a view may still load its editor (10 s). */
const LOOK_MS = 50;
const LOOKS = 200;

/** Nothing has the focus: the page has it, or what is gone, closing or behind another view. */
function lost(): boolean {
  const now = document.activeElement;
  return (
    !(now instanceof HTMLElement) ||
    now === document.body ||
    !now.isConnected ||
    now.closest('[inert], [data-overlay][data-state="closed"]') !== null
  );
}

const stripTab = (id: string) =>
  document.querySelector<HTMLElement>(`[role="tab"][data-tab-id="${CSS.escape(id)}"]`);

/**
 * The focus goes into tab `id`: to its composer or its editor as soon as it is there, else to its tab
 * in the strip. It waits while a dialog is open or the view loads, and leaves the focus where it is
 * once something has it. Returns the cancel.
 */
export function focusInto(id: string): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let left = LOOKS;
  const look = (): void => {
    const tab = layout.tabs.find((other) => other.id === id);
    if (!tab || !lost()) return;
    const view = modalOpen()
      ? null
      : document.querySelector<HTMLElement>(`[data-tab-view="${CSS.escape(id)}"]:not([inert])`);
    const keys = KEYS[tab.kind];
    const into = view && (keys ? view.querySelector<HTMLElement>(keys) : stripTab(id));
    into?.focus({ preventScroll: true });
    if (into && document.activeElement === into) return;
    if (left-- > 0) timer = setTimeout(look, LOOK_MS);
    // What never came: its tab says where the user is.
    else if (view) stripTab(id)?.focus({ preventScroll: true });
  };
  look();
  return () => clearTimeout(timer);
}

/**
 * The keys go into tab `id` from wherever they are now: the row or the button that opened it, or the
 * view that just gave way to it. Returns the cancel.
 */
export function handInto(id: string): () => void {
  // Without a page (the tests of the actions) there are no keys to hand.
  if (globalThis.document === undefined) return () => {};
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  return focusInto(id);
}

/**
 * Tab `id` came on screen: when the keys were in the view that gave way, or on its tab in the strip
 * (a key or a command switched tabs), the new tab takes them. Anywhere else they stay. Returns the
 * cancel.
 */
export function followTab(id: string): () => void {
  const at = document.activeElement;
  if (at instanceof HTMLElement && at.closest('[data-tab-strip]') && at.dataset.tabId !== id) at.blur();
  return focusInto(id);
}
