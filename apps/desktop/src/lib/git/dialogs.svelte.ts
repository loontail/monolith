// The dialog or popover a click in the Git views asked for: one at a
// time. The core's own questions are in `gitOps.ask` and stand before it.

import type { GitOp, StashRef } from './api';
import type { RepoState } from './repo.svelte';

export type GitDialog =
  /** publish: Publish, on New repository with the push ticked. */
  | { kind: 'addRemote'; repo: RepoState; publish?: boolean }
  | { kind: 'editAddress'; repo: RepoState; remote: string; address: string }
  | { kind: 'renameRemote'; repo: RepoState; remote: string }
  | { kind: 'removeRemote'; repo: RepoState; remote: string }
  | { kind: 'renameBranch'; repo: RepoState; name: string }
  /** The remote's branch a local branch follows; `current`: what it follows now (`origin/main`). */
  | { kind: 'upstream'; repo: RepoState; name: string; current: string | null }
  | { kind: 'deleteTag'; repo: RepoState; name: string }
  | { kind: 'renameStash'; repo: RepoState; stash: StashRef }
  | { kind: 'dropStash'; repo: RepoState; stash: StashRef }
  | { kind: 'stashBranch'; repo: RepoState; stash: StashRef }
  | { kind: 'stash'; repo: RepoState }
  | { kind: 'tag'; repo: RepoState; commit: string }
  /** Commits of the branch's own line made one; newest first. */
  | { kind: 'squash'; repo: RepoState; commits: readonly string[] }
  | { kind: 'clone'; projectId: string }
  /** What an operation printed. */
  | { kind: 'output'; repo: RepoState; op: number; of: GitOp; hook: boolean };

export class GitDialogs {
  shown = $state.raw<GitDialog | null>(null);

  open(dialog: GitDialog): void {
    this.shown = dialog;
  }

  close(): void {
    this.shown = null;
  }
}
