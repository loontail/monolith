// Where the keyboard goes after Search, a row of the side bar or a key opened something:
// into the tab it opened, once that shows and no dialog is
// over it. What the user types while it comes (a chat whose events are still read, New chat being
// made) is not lost: it goes into the draft that tab's composer shows, the caret after it.

import { tick } from 'svelte';
import { modalOpen } from '$lib/keys/modal';
import type { TabKind, TabRef } from '$lib/layout/strip';
import { app, layout, sessions } from '$lib/stores';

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
/** How long it looks at most, a frame at a time: a view may still load its editor, ms. */
const LOOK_MS = 10_000;

/**
 * A view on its way out: behind another (inert), or one that stays through the frame of the press
 * that chose another tab (CenterArea's `data-tab-leaving`).
 */
const GONE = '[inert], [data-tab-leaving]';

/** Nothing has the focus: the page has it, or what is gone, closing or behind another view. */
function lost(): boolean {
  const now = document.activeElement;
  return (
    !(now instanceof HTMLElement) ||
    now === document.body ||
    !now.isConnected ||
    now.closest(`${GONE}, [data-overlay][data-state="closed"]`) !== null
  );
}

const stripTab = (id: string) =>
  document.querySelector<HTMLElement>(`[role="tab"][data-tab-id="${CSS.escape(id)}"]`);

/**
 * What the view shows of its tab now. The chat tab has a column of its own for each chat
 * (`ChatTab`'s `data-chat-view`): the one of a chat that was there before is no place for the keys.
 */
function showing(view: HTMLElement, tab: TabRef): HTMLElement | null {
  if (tab.kind !== 'chat') return view;
  return view.querySelector<HTMLElement>(`[data-chat-view="${CSS.escape(tab.chatId ?? '')}"]`);
}

/**
 * The draft a tab's composer shows (a chat's, New chat's); null: a tab without one, and an archived
 * chat, which takes no message (its bar stands in its composer's place).
 */
function draftOf(tab: TabRef): { text: string; set: (text: string) => void } | null {
  const chat = tab.kind === 'chat' ? tab.chatId : null;
  if (chat) {
    if (app.chat(chat)?.session.archived === true) return null;
    return { text: sessions.get(chat)?.draft ?? '', set: (text) => sessions.editDraft(chat, text) };
  }
  if (tab.kind !== 'new') return null;
  return { text: sessions.home.draft, set: (text) => sessions.home.editDraft(text) };
}

/**
 * The character a key types, with nothing held that makes it a command (AltGr, which a layout types
 * characters with, holds Ctrl and Alt on Windows); null: none.
 */
function typed(event: KeyboardEvent): string | null {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return null;
  const altGr = event.ctrlKey && event.altKey && event.getModifierState?.('AltGraph') === true;
  if (event.metaKey || ((event.ctrlKey || event.altKey) && !altGr)) return null;
  return [...event.key].length === 1 ? event.key : null;
}

/** The look on its way: a newer one takes its place, as the user's newer move decides. */
let looking: (() => void) | null = null;

/**
 * The focus goes into tab `id`: to its composer or its editor as soon as it is there, else to its tab
 * in the strip. It first lets the update in flight draw what was just opened, then looks at each frame
 * while a dialog is open or the view loads, and leaves the focus where it is once something has it.
 * Meanwhile what the user types with the focus nowhere goes into the tab's draft, and Backspace takes
 * it back; the caret comes after it. Returns the cancel.
 */
export function focusInto(id: string): () => void {
  looking?.();
  let frame = 0;
  let cancelled = false;
  const until = performance.now() + LOOK_MS;
  /** What was typed into the draft meanwhile, a character each. */
  const kept: string[] = [];
  const onkeydown = (event: KeyboardEvent): void => {
    const tab = layout.tabs.find((other) => other.id === id);
    // A dialog over the window keeps what is typed from the view under it.
    const draft = tab && lost() && !modalOpen() ? draftOf(tab) : null;
    if (!draft) return;
    const char = typed(event);
    const last = kept.at(-1);
    if (char !== null) {
      kept.push(char);
      draft.set(draft.text + char);
    } else if (event.key === 'Backspace' && last !== undefined && draft.text.endsWith(last)) {
      kept.pop();
      draft.set(draft.text.slice(0, -last.length));
    } else return;
    event.preventDefault();
  };
  const stop = (): void => {
    cancelled = true;
    cancelAnimationFrame(frame);
    window.removeEventListener('keydown', onkeydown);
    if (looking === stop) looking = null;
  };
  looking = stop;
  // After the window's own keys (registered before it), which a chord of theirs keeps from it.
  window.addEventListener('keydown', onkeydown);
  const look = (): void => {
    const tab = layout.tabs.find((other) => other.id === id);
    if (cancelled) return;
    if (!tab || !lost()) return stop();
    const view = modalOpen()
      ? null
      : document.querySelector<HTMLElement>(`[data-tab-view="${CSS.escape(id)}"]:not([inert])`);
    const keys = KEYS[tab.kind];
    const into = view && (keys ? showing(view, tab)?.querySelector<HTMLElement>(keys) : stripTab(id));
    into?.focus({ preventScroll: true });
    if (into && document.activeElement === into) {
      // What was typed meanwhile is before the caret.
      if (kept.length > 0 && into instanceof HTMLTextAreaElement)
        into.setSelectionRange(into.value.length, into.value.length);
      return stop();
    }
    if (performance.now() < until) {
      frame = requestAnimationFrame(look);
      return;
    }
    stop();
    // What never came: its tab says where the user is.
    if (view) stripTab(id)?.focus({ preventScroll: true });
  };
  void tick().then(look);
  return stop;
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

/** What had the keys last; the page itself never counts. */
let held: Element | null = null;

/** Remembers what has the keys, so a tab that comes on screen knows where they were. */
export function trackKeys(): () => void {
  const onfocusin = (event: FocusEvent) => {
    if (event.target instanceof Element) held = event.target;
  };
  document.addEventListener('focusin', onfocusin);
  return () => {
    document.removeEventListener('focusin', onfocusin);
    held = null;
  };
}

/**
 * The keys were in what gave way to tab `id`: another tab's view that went off screen (the centre
 * makes it inert) or is on its way (it stays through the frame of the press, `data-tab-leaving`),
 * another tab of the strip, or something gone. The chat beside a page stays on screen while the
 * pages switch: its keys stay.
 */
function gaveWay(at: Element, id: string): boolean {
  if (!at.isConnected) return true;
  const view = at.closest('[data-tab-view]');
  if (view) return view.getAttribute('data-tab-view') !== id && view.matches(GONE);
  const tab = at.closest('[data-tab-strip]') ? at.closest<HTMLElement>('[data-tab-id]') : null;
  return tab !== null && tab.dataset.tabId !== id;
}

/**
 * Tab `id` came on screen: when the keys were in the view that gave way, or on another tab in the
 * strip (a key or a command switched tabs), the new tab takes them. Anywhere else, and before
 * anything had them, they stay. Returns the cancel.
 */
export function followTab(id: string): () => void {
  const now = document.activeElement;
  const at = now instanceof HTMLElement && now !== document.body ? now : held;
  if (!at || !gaveWay(at, id)) return () => {};
  if (now instanceof HTMLElement && now !== document.body) now.blur();
  return focusInto(id);
}
