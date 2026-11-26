// How the content of a menu or popover that was built before the design system (`dropdown-menu/`,
// `popover/`) is closed from outside: its root sets its own `open`, which the registry of what floats
// calls when a page takes the focus or the window goes to the back (browser.md 2.0, rule 5). Never a
// synthetic Esc, which would reach the chat.

import { getContext, setContext } from 'svelte';

const KEY = Symbol('old-close');

/** The root of an old menu or popover: how it closes. */
export function setOldClose(close: () => void): void {
  setContext(KEY, close);
}

/** How the root this content stands in closes; nothing outside such a root. */
export function oldClose(): (() => void) | undefined {
  return getContext<(() => void) | undefined>(KEY);
}
