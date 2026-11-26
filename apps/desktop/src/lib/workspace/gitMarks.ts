// Git's marks for the Files tree from the Git area's checkouts (git.md 5.1): the changed files of each
// checkout that meets the tree's folder, read and kept fresh while the tree shows them, as the tree's
// letters, folder dots and ghosts (treeMarks.ts).

import type { GitProjects } from '$lib/git/projects.svelte';
import { buildMarks, markKey, type Marks, NO_MARKS } from './treeMarks';

/**
 * The checkouts whose files the tree of the folder at `root` shows: the deepest one around it (or
 * the folder itself), and every one inside it. Ids, in the list's order.
 */
export function checkoutsAt(git: GitProjects, projectId: string, root: string): string[] {
  const top = markKey(root);
  const views = git.project(projectId).repos.filter((r) => r.problem === null);
  const around = views
    .filter((r) => {
      const k = markKey(r.path);
      return top === k || top.startsWith(`${k}/`);
    })
    .sort((a, b) => b.path.length - a.path.length)[0];
  return views.filter((r) => r === around || markKey(r.path).startsWith(`${top}/`)).map((r) => r.id);
}

/** Keeps these checkouts read while the tree shows them; returns the release. Call it in an effect. */
export function lookAt(git: GitProjects, ids: readonly string[]): () => void {
  const releases = ids.map((id) => git.repo(id)?.look('panel'));
  return () => {
    for (const release of releases) release?.();
  };
}

/** The marks of these checkouts; none until one of them was read. */
export function marksOf(git: GitProjects, ids: readonly string[]): Marks {
  const read = ids.flatMap((id) => {
    const repo = git.repo(id);
    return repo?.detail ? [{ path: repo.view.path, files: repo.files }] : [];
  });
  return read.length === 0 ? NO_MARKS : buildMarks(read);
}
