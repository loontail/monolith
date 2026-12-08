// The webview's own menu on a right click (WebView2's Back, Refresh, Save as, Print… on Windows,
// WebKit's Reload on macOS) is the clearest sign of a browser under the app: its Refresh reloads the
// whole window, its Save as and Print act on the app's own page. It never shows over the app's own
// things, the frame, a head, a row, an island's empty room, Settings or a dialog: a right click there
// does nothing. A component's own menu acts first (its handler prevents the default before the
// window's hears it). The engine keeps its menu where it edits or copies: a text field (Cut, Copy,
// Paste, spelling), a code editor, the terminal, and text the user selected under the pointer. A
// development build lets Shift with the right click through, for the inspector.

/** What edits text, and keeps the engine's editing menu. */
const EDITING = 'textarea, [contenteditable]:not([contenteditable="false"]), .cm-editor, .xterm';

/** The kinds of `<input>` the engine's editing menu is for. */
const TEXT_INPUTS = new Set(['text', 'search', 'url', 'email', 'tel', 'password', 'number']);

/** Whether text the user selected lies under the pointer at `target`, or in the same selectable text. */
function selectedAt(target: Element): boolean {
  const selection = target.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  const region = target.closest('.select-text') ?? target;
  for (let i = 0; i < selection.rangeCount; i++) {
    const range = selection.getRangeAt(i);
    if (range.intersectsNode(target) || region.contains(range.commonAncestorContainer)) return true;
  }
  return false;
}

/** Whether the right click `event` keeps the engine's own menu. */
export function keepsEngineMenu(event: MouseEvent, devBuild: boolean): boolean {
  const target = event.target;
  if (!(target instanceof Element)) return false;
  if (devBuild && event.shiftKey) return true;
  if (target.closest(EDITING)) return true;
  const input = target.closest('input');
  if (input && TEXT_INPUTS.has(input.type)) return true;
  return selectedAt(target);
}

/** From now on the engine's own menu shows only where it edits or copies; returns what stops it. */
export function quietPageMenu(win: Window = window, devBuild: boolean = import.meta.env.DEV): () => void {
  const onMenu = (event: MouseEvent) => {
    if (event.defaultPrevented || keepsEngineMenu(event, devBuild)) return;
    event.preventDefault();
  };
  // Bubbling, last: a component's own menu has acted by then.
  win.addEventListener('contextmenu', onMenu);
  return () => win.removeEventListener('contextmenu', onMenu);
}
