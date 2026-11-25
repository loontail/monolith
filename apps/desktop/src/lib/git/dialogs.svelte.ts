// The dialog or popover a click in the Git views asked for (docs/design/redesign/git.md 2.9): one at a
// time. The core's own questions are in `gitOps.ask` and stand before it.

import type { GitOp, StashRef } from './api';
import type { RepoState } from './repo.svelte';

export type GitDialog =
  | { kind: 'addRemote'; repo: RepoState }
  | { kind: 'editAddress'; repo: RepoState; remote: string; address: string }
  | { kind: 'renameRemote'; repo: RepoState; remote: string }
  | { kind: 'removeRemote'; repo: RepoState; remote: string }
  | { kind: 'renameBranch'; repo: RepoState; name: string }
  | { kind: 'deleteBranch'; repo: RepoState; name: string }
  | { kind: 'deleteTag'; repo: RepoState; name: string }
  | { kind: 'renameStash'; repo: RepoState; stash: StashRef }
  | { kind: 'dropStash'; repo: RepoState; stash: StashRef }
  | { kind: 'stashBranch'; repo: RepoState; stash: StashRef }
  | { kind: 'stash'; repo: RepoState }
  | { kind: 'tag'; repo: RepoState; commit: string }
  | { kind: 'move'; repo: RepoState; commit: string }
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
