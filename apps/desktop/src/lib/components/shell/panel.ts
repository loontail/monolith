// What the right column and its buttons share.

import { tick } from 'svelte';
import { git } from '$lib/git';
import { headCommit } from '$lib/git/pane';
import type { PanelChat } from '$lib/git/projects.svelte';
import type { ProjectId } from '$lib/ipc/client';
import { ISLAND_GAP } from '$lib/layout/island.svelte';
import { NEW_TAB } from '$lib/layout/strip';
import { app, layout, sessions } from '$lib/stores';
import type { ColumnId } from '$lib/stores/layout.svelte';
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

/**
 * A pane with nothing to be about where the user is: neither its button nor the pane shows. Changes
 * outside every repository, and in Git while the tab has no checkout it can read (the tab says why);
 * Commit details anywhere but in Git, and there without a commit to show.
 */
export function panelOff(id: ColumnId): boolean {
  if (id !== 'changes' && id !== 'commit') return false;
  const projectId = layout.projectId;
  if (layout.active.kind === 'git') {
    const repo = projectId === null ? null : git.shown(projectId, 'tab');
    return repo === null || (id === 'commit' && headCommit(repo) === null);
  }
  if (id === 'commit') return true;
  return projectId !== null && git.outside(projectId, panelContext().checkout);
}
layout.panelOff = panelOff;

/** The chat New chat would start in the project, as the Changes panel and the + menu see it. */
export function draftChat(projectId: ProjectId): PanelChat {
  const worktreeId = sessions.home.worktreeFor(projectId);
  return { session: { id: NEW_TAB, projectId, worktreeId } };
}

/**
 * The room a view leaves the column at its right while the column stands open over it (where it has
 * no room beside it), the frame between them included; 0 where it stands beside the view, or is
 * closed.
 */
export function roomOverView(): number {
  return layout.floats && layout.panelShown !== null ? layout.panelSize + ISLAND_GAP : 0;
}

/**
 * The width the content leaves a view beside the column docked, whether it is open or not; the
 * content's where the column stands over the view instead, 0 before the content is measured.
 */
export function besideColumn(): number {
  const content = layout.contentWidth;
  return content === 0 || layout.floats ? content : content - layout.panelSize - ISLAND_GAP;
}

/**
 * Esc in a view the column stands over (where it has no room beside it): the column closes first.
 * False where it stands beside the view, or is closed.
 */
export function closeOverView(): boolean {
  if (!layout.floats || layout.panelShown === null) return false;
  layout.closePanel();
  return true;
}

/**
 * Focuses the button of a pane, in the frame row's layout group (TitleBar). A tab's own pane (Git's
 * Commit details) has no button there: the focus goes back into the tab, where it opens it.
 */
export async function focusPanelButton(id: ColumnId): Promise<void> {
  await tick();
  const shown = (selector: string) =>
    [...document.querySelectorAll<HTMLElement>(selector)].find((el) => !el.closest('[inert]'));
  (shown(`[data-panel-button="${id}"]`) ?? shown('[data-column-return]'))?.focus({ preventScroll: true });
}
