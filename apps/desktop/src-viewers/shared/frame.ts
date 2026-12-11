// A viewer page's side of the message schema (../../src/lib/viewers/protocol.ts).
//
// The page talks to its parent only: messages go to the parent's origin, and only messages
// from the parent window with that origin are read, then parsed with the schema's caps. The
// parent's origin is the frame's embedder as the browser reports it; `frame-ancestors` in
// this page's CSP already limits embedders to the app's origins.

import { parseToFrame, type FromFrame, type ToFrame, type ViewerPage } from '../../src/lib/viewers/protocol';

export * from '../../src/lib/viewers/protocol';
// The page's scroll bars are the app's: the same layer over it (main.ts imports their stylesheet).
export { followScrollbars } from '../../../../packages/design-system/src/base/scrollbars';

function embedder(): string | null {
  if (window.parent === window) return null;
  const origin = location.ancestorOrigins?.[0];
  return origin && origin !== 'null' ? origin : null;
}

/** The parent's origin, or null when the page is not framed (then it does nothing). */
export const parentOrigin = embedder();

export function send(message: FromFrame, transfer: Transferable[] = []): void {
  if (parentOrigin) window.parent.postMessage(message, parentOrigin, transfer);
}

/** Starts listening and says `ready`. */
export function listen(page: ViewerPage, handle: (message: ToFrame) => void): void {
  if (!parentOrigin) return;
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.origin !== parentOrigin) return;
    const message = parseToFrame(event.data);
    if (message) handle(message);
  });
  send({ v: 1, type: 'ready', page });
}

/** Keys the frame keeps from the app while it has focus: find and Escape go to the toolbar. */
export function forwardShortcuts(): void {
  document.addEventListener(
    'keydown',
    (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        send({ v: 1, type: 'shortcut', key: 'find' });
      } else if (e.key === 'Escape') {
        send({ v: 1, type: 'shortcut', key: 'escape' });
      }
    },
    true,
  );
}
