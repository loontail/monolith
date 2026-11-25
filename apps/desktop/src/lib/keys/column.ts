// Whose a key is while a page stands beside the chat (docs/design/redesign/browser.md 2.12): the
// column's that has the focus. The chat's own keys (Esc, Send, Allow once, Deny, Stop) never act on
// a key that came from a page, nor on one typed in the browser's column: beside a page they must
// never stop a turn or answer a card.

/** The chat's column in the centre: the view of the chat tab. */
export const CHAT_COLUMN = '[data-center-view="chat"]';

export interface ColumnFacts {
  /** The key came from a page of the browser pane (`browser.pageKeys`). */
  fromPage: boolean;
  /** A page stands beside the chat (`layout.beside`). */
  beside: boolean;
}

/**
 * Whether a key is the chat's to act on. With the chat alone on screen it is, as it was; beside a
 * page only where it was typed in the chat's column. Where nothing in the document has the focus a
 * page may have it, so that is not the chat's either.
 */
export function chatHasKeys(event: Event, { fromPage, beside }: ColumnFacts): boolean {
  if (fromPage) return false;
  if (!beside) return true;
  const at = event.target instanceof Element ? event.target : null;
  return at?.closest(CHAT_COLUMN) != null;
}
