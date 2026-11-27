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
 * Call it in a click on a control whose action mostly removes it (a message goes out again, the line
 * is no longer the last): once the rows changed, a focus that fell to the page goes to the
 * transcript (docs/design/redesign/chat.md 2.22). A dialog or menu the action opened keeps it.
 */
export function staysInLog(event: Event): void {
  const log = (event.currentTarget as HTMLElement | null)?.closest<HTMLElement>('[role="log"]');
  if (log) void tick().then(() => giveBack(null, [log]));
}
