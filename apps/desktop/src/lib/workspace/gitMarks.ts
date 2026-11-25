// Git's marks for the Files tree from the Git area's list of a project's repositories (git.md 5.1
// `git.marks`, `folderMark`, `ghosts`): the status of each repository, read while a view of the
// project shows, as the tree's letters, folder dots and ghosts (treeMarks.ts).

import type { RepoList } from '$lib/git/compat';
import { buildMarks, type Marks, NO_MARKS } from './treeMarks';

/** The marks of a project's repositories; none while the list loads or has no status. */
export function marksOf(list: RepoList | null): Marks {
  const repos = (list?.repos ?? []).filter((r) => r.status !== null);
  if (repos.length === 0) return NO_MARKS;
  return buildMarks(repos.map((r) => ({ path: r.path, files: r.status?.files ?? [] })));
}
