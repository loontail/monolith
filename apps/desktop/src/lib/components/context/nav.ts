// The way between the Context panel's pages, for its body (Esc, a row of the home that shows a thing
// of Loaded) and for the page menu in its header: the home stands where it was scrolled, another
// page starts at its top. On the way home the focus goes back to the home's row or button that
// showed a thing of Loaded (`data-reveals`), else to the page menu's button. One Context panel shows
// at a time: its body is the one attached.

import { tick } from 'svelte';
import type { ContextPage } from '$lib/context/pages';
import { layout } from '$lib/stores';

let body: HTMLElement | null = null;
/** Where the home was scrolled when another page showed over it. */
let homeAt = 0;
/** The home's row or button (`data-reveals`) that showed a thing of Loaded. */
let revealed: string | null = null;

/** The panel's body while it shows; a new one starts with the home at its top and no row noted. */
export function attachContextBody(element: HTMLElement): () => void {
  body = element;
  homeAt = 0;
  revealed = null;
  return () => {
    if (body === element) body = null;
  };
}

function noteHome(): void {
  if (body && layout.context.page === 'home') homeAt = body.scrollTop;
}

/**
 * A thing of Loaded is about to show from the page on screen: the home's scroll is noted, and the
 * row or button of the home that has the focus, which takes it back on the way home.
 */
export function noteReveal(): void {
  if (!body || layout.context.page === 'loaded') return;
  noteHome();
  const now = document.activeElement;
  const from = now instanceof HTMLElement && body.contains(now) ? now.closest('[data-reveals]') : null;
  revealed = from?.getAttribute('data-reveals') ?? null;
}

/**
 * Shows a page: the home where it was scrolled, another one at its top. On the way home, the row or
 * button that showed a thing of Loaded, which is to take the focus; else null. Any move forgets it.
 */
export async function showContextPage(next: ContextPage): Promise<HTMLElement | null> {
  const shown = revealed;
  revealed = null;
  if (layout.context.page !== next) {
    noteHome();
    layout.setContext({ page: next });
    await tick();
    if (body) body.scrollTop = next === 'home' ? homeAt : 0;
  }
  if (next !== 'home' || shown === null) return null;
  return body?.querySelector<HTMLElement>(`[data-reveals="${CSS.escape(shown)}"]`) ?? null;
}

/** The page menu's button in the panel's header. */
export function pagesButton(): HTMLElement | null {
  return body?.closest('[data-panel]')?.querySelector<HTMLElement>('[data-context-pages]') ?? null;
}

/** Esc on a page: the home, the focus on the row that showed a thing of Loaded or on the page menu. */
export async function goHome(): Promise<void> {
  const row = await showContextPage('home');
  (row ?? pagesButton())?.focus({ preventScroll: true });
}
