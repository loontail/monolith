// Opening a project's Git tab at a repository (ADR 0030: one Git tab per project). Which of its
// repositories the tab shows is kept here for this run, until GT-2's store has the pick.
// Opening is a tab only; nothing is written anywhere.

import { SvelteMap } from 'svelte/reactivity';
import type { ProjectId } from '$lib/ipc/bindings';
import type { TabTarget } from '$lib/layout/strip';
import { layout } from '$lib/stores';
import type { Repo } from './compat';
import { git } from './index';
import type { GitFocus } from './store.svelte';

const picked = new SvelteMap<ProjectId, string>();

/** The folder of the repository the project's Git tab shows; null: its first one. */
export const pickedRepo = (projectId: ProjectId): string | null => picked.get(projectId) ?? null;

export function pickRepo(projectId: ProjectId, path: string): void {
  picked.set(projectId, path);
}

export function repoTarget(projectId: string, repo: Pick<Repo, 'path'>): TabTarget {
  return { scope: { kind: 'project', id: projectId }, base: repo.path, path: '' };
}

/** Opens (or shows) the project's Git tab at a repository, optionally at a change or commit. */
export function openRepo(projectId: string, repo: Repo, focus: GitFocus | null = null): void {
  if (focus) git.focus[repo.id] = focus;
  pickRepo(projectId, repo.path);
  layout.openGit(projectId);
}
