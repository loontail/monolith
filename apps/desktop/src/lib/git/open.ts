// Opening a repository's full Git view as a centre tab (W4-04; ide-layout.md §2.1, §6.3):
// a `gitRepo` tab titled "Git" with the repository's name as its hint. Two repositories
// are two tabs. Opening is a tab only; nothing is written anywhere.

import { targetId, type TabTarget } from '$lib/layout/tabs';
import { layout } from '$lib/stores';
import type { Repo } from './compat';
import { git } from './index';
import type { GitFocus } from './store.svelte';

export function repoTarget(projectId: string, repo: Pick<Repo, 'path'>): TabTarget {
  return { scope: { kind: 'project', id: projectId }, base: repo.path, path: '' };
}

/** Opens (or shows) the repository's tab, optionally at a change or commit. */
export function openRepo(
  projectId: string,
  repo: Repo,
  focus: GitFocus | null = null,
  background = false,
): void {
  if (focus) git.focus[repo.id] = focus;
  const target = repoTarget(projectId, repo);
  layout.open(
    { id: targetId('gitRepo', target), kind: 'gitRepo', title: 'Git', target },
    { keep: true, background },
  );
}
