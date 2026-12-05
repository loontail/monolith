// Which pane of the right column belongs to what Git's graph selects: the uncommitted changes are
// Changes', a commit, several or a stash Commit details'; and what a selection is, as a word, to tell
// what a pane draws from what is selected. Pure.

import type { RepoState, Selection } from './repo.svelte';

/** The column's pane of a selection. */
export function paneOf(selection: Selection): 'changes' | 'commit' {
  return selection.kind === 'work' ? 'changes' : 'commit';
}

/** What a selection is, as a word: the same for the same commits, another for any other. */
export function selectionKey(selection: Selection): string {
  switch (selection.kind) {
    case 'work':
      return 'work';
    case 'commit':
      return `commit:${selection.id}`;
    case 'commits':
      return `commits:${selection.ids.join(',')}`;
    case 'stash':
      return `stash:${selection.oid}`;
  }
}

/** HEAD's commit, once it is known; null before the first commit. */
export function headCommit(repo: Pick<RepoState, 'head'>): string | null {
  return repo.head?.oid || null;
}
