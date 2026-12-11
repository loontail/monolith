// One Git tab per repository: a tab carries its repository's key (TabRef `repo`) and shows it,
// whatever another tab of the project shows. The project's Git keeps one checkout for "the tab"
// (`git.view(id, 'tab')`, which the Changes column, the commands and Find follow): the tab on screen
// picks its own repository there as it comes (GitTab), and a repository picked while a Git tab is on
// screen (the column head's picker, a submodule, a commit of another repository) opens its own tab
// rather than changing what that one shows. A worktree shows in its repository's tab.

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

/** What a tab of `view` is keyed and called by: its name, none for the project's folder itself. */
export function repoTab(projectId: string, view: RepoView): { key: string; title: string } {
  return { key: view.key, title: view.kind === 'root' ? '' : git.nameOf(projectId, view) };
}

/** The Git tab of the repository `view` belongs to, opened or shown. */
export function openRepoTab(projectId: string, view: RepoView): void {
  const main = mainOf(projectId, view);
  layout.openGit(projectId, main ? repoTab(projectId, main) : undefined);
}
