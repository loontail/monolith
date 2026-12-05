// Which pane of the right column belongs to what Git's graph selects: the uncommitted changes are
// Changes', a commit, several or a stash Commit details'. Pure.

import type { RepoState, Selection } from './repo.svelte';

/** The column's pane of a selection. */
export function paneOf(selection: Selection): 'changes' | 'commit' {
  return selection.kind === 'work' ? 'changes' : 'commit';
}

/** HEAD's commit, once it is known; null before the first commit. */
export function headCommit(repo: Pick<RepoState, 'head'>): string | null {
  return repo.head?.oid || null;
}
