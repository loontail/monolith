// The context panel's project-section views (W3-13 phase B): one entry per PROJECT_VIEWS id
// (stores/ui.svelte.ts), enforced by the type. W4-04 swaps in its repository list for `git`
// and W4-05 its find in files for `search`, each turning its PROJECT_VIEW_SHOWN entry on:
// until then the view is not listed (ui-v2 R1: no teasers).

import type { Component } from 'svelte';
import type { ProjectId, SessionListItem } from '$lib/ipc/client';
import type { ProjectView } from '$lib/stores/ui.svelte';
import FileTree from '../workspace/FileTree.svelte';
import SearchPanel from '../workspace/SearchPanel.svelte';
import ProjectPlaceholder from './ProjectPlaceholder.svelte';

export interface ProjectViewProps {
  projectId: ProjectId;
  /** The chat in view, if any (its worktree is the default folder, its files are marked). */
  chat: SessionListItem | undefined;
}

export const PROJECT_VIEW_VIEWS: Readonly<Record<ProjectView, Component<ProjectViewProps>>> = {
  // W3-14: the tree with file operations.
  files: FileTree,
  git: ProjectPlaceholder,
  // W4-05: find and replace in files.
  search: SearchPanel,
};

/** Views listed only while they work; the others are always listed. */
export const PROJECT_VIEW_SHOWN: Readonly<Partial<Record<ProjectView, () => boolean>>> = {
  // W4-04: the project's repositories, each openable as a `gitRepo` tab.
  git: () => false,
};

/** The project views the panel lists, in order. */
export function shownProjectViews<T extends { id: ProjectView }>(views: readonly T[]): T[] {
  return views.filter((view) => PROJECT_VIEW_SHOWN[view.id]?.() ?? true);
}
