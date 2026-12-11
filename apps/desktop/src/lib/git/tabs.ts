// One Git tab per repository: a tab carries its repository's key (TabRef `repo`) and shows it,
// whatever another tab of the project shows. The project's Git keeps one checkout for "the tab"
// (`git.view(id, 'tab')`, which the Changes column, the commands and Find follow): the tab on screen
// shows its own checkout there as it comes (GitTab), the one it showed when it was last on screen (a
// worktree of its repository) or its repository, and a repository picked while a Git tab is on
// screen (the column head's picker, a submodule, a commit of another repository) opens its own tab
// rather than changing what that one shows. A worktree shows in its repository's tab. None of this
// moves the project's pick, which the Changes panel beside a chat shows.

import type { TabRef } from '$lib/layout/strip';
import { layout } from '$lib/stores';
import type { RepoView } from './api';
import { git } from './index';

/** The repository a checkout belongs to: a worktree's own repository, else the checkout itself. */
export function mainOf(projectId: string, view: RepoView | null): RepoView | null {
  if (view?.kind !== 'worktree') return view;
  return git.project(projectId).repos.find((r) => r.id === view.parent) ?? null;
}

/** The repository a Git tab shows, once the project's list has it; null: none of its own yet. */
export function ownRepo(tab: TabRef): RepoView | null {
  if (tab.repo === undefined) return null;
  return (
    git.project(tab.projectId ?? '').repos.find((r) => r.key === tab.repo && r.kind !== 'worktree') ?? null
  );
}

/** The checkout each Git tab showed when it was last on screen, by the tab's id. */
const shownBefore = new Map<string, string>();

/** The checkout a Git tab shows now, to show again when it comes back. */
export function keepShown(tabId: string, repoId: string): void {
  shownBefore.set(tabId, repoId);
}

/**
 * The checkout a Git tab coming on screen shows: the one it showed when it was last on screen, while
 * it is still a checkout of the tab's repository, else that repository.
 */
export function comeBack(projectId: string, tabId: string, own: RepoView): string {
  const before = shownBefore.get(tabId);
  if (before === undefined || before === own.id) return own.id;
  const view = git.project(projectId).repos.find((r) => r.id === before) ?? git.repo(before)?.view ?? null;
  if (view !== null && mainOf(projectId, view)?.key === own.key) return before;
  shownBefore.delete(tabId);
  return own.id;
}

/** What a tab of `view` is keyed and called by: its name, none for the project's folder itself. */
export function repoTab(projectId: string, view: RepoView): { key: string; title: string } {
  return { key: view.key, title: view.kind === 'root' ? '' : git.nameOf(projectId, view) };
}

/** The Git tab of the repository `view` belongs to, opened or shown. */
export function openRepoTab(projectId: string, view: RepoView): void {
  const main = mainOf(projectId, view);
  layout.openGit(projectId, main ? repoTab(projectId, main) : undefined);
}
