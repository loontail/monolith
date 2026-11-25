// What the right panel and its buttons share (docs/design/redesign/shell.md 2.6).

import { tick } from 'svelte';
import { app, layout, sessions } from '$lib/stores';
import type { PanelId } from '$lib/stores/layout.svelte';
import type { PanelContext } from './registry';

/** What the panels are about: the chat of the first tab, whatever tab shows, and the project in view. */
export function panelContext(): PanelContext {
  const chat = layout.chatId ? (app.chat(layout.chatId) ?? null) : null;
  return {
    projectId: layout.projectId,
    chat,
    session: chat ? (sessions.get(chat.session.id) ?? null) : null,
  };
}

/**
 * Focuses the button of a panel where it is now: the buttons stand in the panel's own header while
 * one is open, else in the tab's.
 */
export async function focusPanelButton(id: PanelId): Promise<void> {
  await tick();
  const all = document.querySelectorAll<HTMLElement>(`[data-panel-button="${id}"]`);
  // A chat behind another tab keeps its header.
  [...all].find((button) => !button.closest('[inert]'))?.focus({ preventScroll: true });
}
