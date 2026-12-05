// Whether the right column beside the Git tab shows a main button of its own that can run: Changes'
// Commit, or the Pop of a stash in Commit details. The sync action that is due in the graph's head
// is then the quieter button, so that one main button shows on screen.

import type { RepoState } from '$lib/git/repo.svelte';
import type { ColumnId } from '$lib/stores/layout.svelte';
import { commitState } from './commitState';

/**
 * `shown`: the column's pane, null while it is closed. Read in a reactive context: it follows the
 * selection, the checkout's state, its draft and its runs.
 */
export function columnMainCanRun(repo: RepoState, shown: ColumnId | null): boolean {
  if (repo.detail === null) return false;
  if (shown === 'changes') return commitState(repo).off === undefined;
  const selection = repo.selection;
  if (shown !== 'commit' || selection.kind !== 'stash') return false;
  // Pop runs on a stash that is still there, with nothing unfinished and the index free.
  const kept = repo.refs?.stashes.some((s) => s.oid === selection.oid) ?? false;
  return kept && repo.detail.op === null && !repo.busy('index');
}
