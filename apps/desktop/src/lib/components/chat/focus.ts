// Where the focus goes when a control of the transcript takes itself away.

import { tick } from 'svelte';
import { giveBack } from '$lib/components/ui/focus';
import { chatActions, layout } from '$lib/stores';
import type { SessionId } from '$lib/runtime/types';
import { focusInto } from '../shell/focus';

/**
 * Branch (the chat menu's, or Branch from here): the new chat opens at once and its composer takes
 * the keys (chat.md 2.3), once the menu that had them (`close`) let go of them with the chat it
 * belonged to.
 */
export async function branchAndFocus(
  id: SessionId,
  fromItem: string | null = null,
  close?: () => void,
): Promise<void> {
  const opened = await chatActions.branch(id, fromItem);
  if (!opened) {
    close?.();
    return;
  }
  await tick();
  // Taken from the menu before it closes, so that its close leaves it there.
  const tab = layout.active.id;
  const view = document.querySelector(`[data-tab-view="${CSS.escape(tab)}"]:not([inert])`);
  view?.querySelector<HTMLElement>('[data-composer] textarea')?.focus({ preventScroll: true });
  close?.();
  // A composer that was not there yet takes it when it comes.
  focusInto(tab);
}

/**
 * The chat left the window (archived, deleted) from a menu or dialog that had the keys: once those
 * let go of them, which leaves them on the page, they go into the tab that came in its place.
 */
export function focusAfterLeaving(): void {
  let left = GONE_LOOKS;
  const look = (): void => {
    const at = document.activeElement;
    const lost =
      !(at instanceof HTMLElement) ||
      at === document.body ||
      !at.isConnected ||
      at.closest('[inert], [data-overlay][data-state="closed"]') !== null;
    if (lost) focusInto(layout.active.id);
    else if (at.closest('[data-overlay]') !== null && left-- > 0) setTimeout(look, GONE_LOOK_MS);
  };
  void tick().then(look);
}

/** How long a control may wait for the runtime before it goes (a frame's look each time). */
const GONE_LOOK_MS = 50;
const GONE_LOOKS = 200;

/**
 * Call it in a click on a control whose action mostly removes it (a message goes out again, the line
 * is no longer the last, a move is undone): once the control went, which may be after the runtime
 * answered, a focus that fell to the page goes to the transcript (docs/design/redesign/chat.md 2.22).
 * A dialog or menu the action opened keeps it, and so does a control that stays.
 */
export function staysInLog(event: Event): void {
  const control = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  const log = control?.closest<HTMLElement>('[role="log"]');
  if (!control || !log) return;
  let left = GONE_LOOKS;
  const look = (): void => {
    if (control.isConnected && left-- > 0) setTimeout(look, GONE_LOOK_MS);
    else giveBack(null, [log]);
  };
  void tick().then(look);
}
