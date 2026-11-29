// What the right panel and its buttons share.

import { tick } from 'svelte';
import { git } from '$lib/git';
import type { PanelChat } from '$lib/git/projects.svelte';
import type { ProjectId } from '$lib/ipc/client';
import { NEW_TAB } from '$lib/layout/strip';
import { app, layout, sessions } from '$lib/stores';
import type { PanelId } from '$lib/stores/layout.svelte';
import type { PanelContext } from './registry';

/**
 * What the panels are about: the chat of the first tab, whatever tab shows, and the project in view;
 * while New chat is the first tab, the chat it would start, in the worktree its draft picked.
 */
export function panelContext(): PanelContext {
  const chat = layout.chatId ? (app.chat(layout.chatId) ?? null) : null;
  const projectId = layout.projectId;
  return {
    projectId,
    chat,
    session: chat ? (sessions.get(chat.session.id) ?? null) : null,
    checkout: layout.chatId === null && projectId ? draftChat(projectId) : chat,
  };
}

/** Changes has nothing to be about outside a repository: neither its button nor the panel shows. */
export function panelOff(id: PanelId): boolean {
  if (id !== 'changes') return false;
  const { projectId, checkout } = panelContext();
  return projectId !== null && git.outside(projectId, checkout);
}
layout.panelOff = panelOff;

/** The chat New chat would start in the project, as the Changes panel and the + menu see it. */
export function draftChat(projectId: ProjectId): PanelChat {
  const worktreeId = sessions.home.worktreeFor(projectId);
  return { session: { id: NEW_TAB, projectId, worktreeId } };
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
