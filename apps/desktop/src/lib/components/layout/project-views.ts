// The context panel's project-section views (W3-13 phase B): one entry per PROJECT_VIEWS id
// (stores/ui.svelte.ts), enforced by the type: W3-14's Files, W4-04's repositories (each
// openable as a `gitRepo` tab) and W4-05's find in files. A view is listed only while it
// works (ui-v2 R1: no teasers).

import type { Component } from 'svelte';
import type { ProjectId, SessionListItem } from '$lib/ipc/client';
import { git } from '$lib/git';
import { layout } from '$lib/stores';
import type { ProjectView } from '$lib/stores/ui.svelte';
import { refusals } from '$lib/workspace/refused.svelte';
import GitPanel from '../git/GitPanel.svelte';
import FileTree from '../workspace/FileTree.svelte';
import SearchPanel from '../workspace/SearchPanel.svelte';

export interface ProjectViewProps {
  projectId: ProjectId;
  /** The chat in view, if any (its worktree is the default folder, its files are marked). */
  chat: SessionListItem | undefined;
}

export const PROJECT_VIEW_VIEWS: Readonly<Record<ProjectView, Component<ProjectViewProps>>> = {
  // W3-14: the tree with file operations.
  files: FileTree,
  // W4-04: the project's repositories.
  git: GitPanel,
  // W4-05: find and replace in files.
  search: SearchPanel,
};

/** Views listed only while they work; the others are always listed. */
export const PROJECT_VIEW_SHOWN: Readonly<Partial<Record<ProjectView, () => boolean>>> = {
  // W4-04: while the project's folder holds a repository (the first ask lists them), or
  // was refused (SEC-01: the view says why there is nothing).
  git: () => git.hasRepos(layout.key) || refusals.of(layout.key) !== null,
};

/** A count beside a view's name (Git: the changed files of the project's repositories). */
export const PROJECT_VIEW_COUNTS: Readonly<Partial<Record<ProjectView, (projectId: ProjectId) => number>>> = {
  git: (projectId) => git.changeCount(projectId),
};

/** The project views the panel lists, in order. */
export function shownProjectViews<T extends { id: ProjectView }>(views: readonly T[]): T[] {
  return views.filter((view) => PROJECT_VIEW_SHOWN[view.id]?.() ?? true);
}
