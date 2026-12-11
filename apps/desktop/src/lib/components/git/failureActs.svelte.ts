// What a Git failure offers, wherever it is told (the Git tab's card, the panel's notice, the popup at
// the pill or the node it failed on): its one button by its code (`FAILURES`), and its output.

import { git, gitDialogs } from '$lib/git';
import { gitProfiles } from '$lib/git-profiles';
import type { GitFailure, GitOp } from '$lib/git/api';
import { openConflict, openWorktree } from '$lib/git/open';
import type { RepoState } from '$lib/git/repo.svelte';
import { pushRemote, signIn } from '$lib/git/signin';
import { FAILURES, failureCode, worktreeAt, type FailureAction } from '$lib/git/words';
import { links } from '$lib/stores';

const LFS = 'https://git-lfs.com';

export interface FailureFacts {
  readonly projectId: string;
  readonly repo: RepoState;
  readonly failed: { readonly failure: GitFailure; readonly op: GitOp } | null;
  /** Where a file's conflicts open: beside the chat (`panel`) or in the Git tab. */
  readonly where: 'panel' | 'tab';
}

export class FailureActs {
  readonly #facts: () => FailureFacts;
  /** The failure whose sign-in was opened: what comes next is the user's to start. */
  #signedIn = $state.raw<GitFailure | null>(null);

  constructor(facts: () => FailureFacts) {
    this.#facts = facts;
  }

  readonly worktree = $derived.by(() => {
    const { failed, repo, projectId } = this.#facts();
    const path = failed?.failure.subject;
    return path
      ? worktreeAt([...(repo.refs?.worktrees ?? []), ...git.worktrees(projectId)], path)
      : undefined;
  });

  readonly remote = $derived.by(() => pushRemote(this.#facts().repo));

  readonly action = $derived.by((): FailureAction => {
    const { failed, repo } = this.#facts();
    if (!failed) return 'none';
    if (failed.failure === this.#signedIn) return 'retry';
    const does: FailureAction = FAILURES[failureCode(failed.failure.code)].action;
    if (does === 'download' && !repo.centre) return 'none';
    if (does === 'output') return failed.failure.output ? 'output' : 'none';
    // A worktree whose folder is gone cannot be opened: it is forgotten instead.
    const worktree = this.worktree;
    if (does === 'openWorktree')
      return !worktree
        ? 'none'
        : worktree.missing
          ? 'forgetWorktree'
          : worktree.repo === null
            ? 'none'
            : does;
    if (does === 'editAddress' && !this.remote) return 'none';
    return does;
  });

  #again(op: GitOp): void {
    const { repo } = this.#facts();
    // A commit again is the commit button's: its push after it too, where the button pushes.
    if (op.op === 'commit') void repo.send(op.skipHooks);
    else void repo.act(op);
  }

  /** The failure's one button. */
  act(): void {
    const { failed, repo, projectId, where } = this.#facts();
    if (!failed) return;
    const { failure, op } = failed;
    const { remote, worktree } = this;
    // What was pressed: the button turns into "Try again" below.
    const pressed = this.action;
    switch (pressed) {
      case 'signIn':
      case 'connect':
        // The Connect dialog for the repository's profile, with its host filled in.
        this.#signedIn = failure;
        signIn(repo, remote, pressed === 'connect' ? { step: 'hostKey' } : {});
        break;
      case 'choose':
        gitProfiles.pickerFor = repo.id;
        break;
      case 'output':
        this.showOutput();
        break;
      case 'editAddress':
        if (remote)
          gitDialogs.open({ kind: 'editAddress', repo, remote: remote.name, address: remote.address });
        break;
      case 'retry':
        this.#again(op);
        break;
      case 'pull':
        // A branch that is not checked out is pulled as itself, never HEAD's.
        if (op.op === 'branchPush') void repo.act({ op: 'branchPull', name: op.name });
        else repo.pull();
        break;
      case 'fetch':
        repo.fetch();
        break;
      case 'removeLock':
        void repo.act({ op: 'removeLock' });
        break;
      case 'openWorktree':
        if (worktree) openWorktree(projectId, worktree);
        break;
      case 'forgetWorktree':
        if (worktree) void repo.act({ op: 'worktreeForget', path: worktree.path });
        break;
      case 'skip':
        void repo.act({ op: 'skip' });
        break;
      case 'showConflicts': {
        const [first] = repo.groups.conflicts;
        repo.select({ kind: 'work' });
        repo.dismiss();
        // From the panel the file's tab shows its conflicts beside the chat; from the Git tab, there.
        if (first) openConflict(projectId, repo, first.path, where);
        break;
      }
      case 'longPaths':
        void repo.act({ op: 'allowLongPaths' });
        break;
      case 'installLfs':
        links.request(LFS);
        break;
      case 'download':
        if (repo.centre) void repo.act({ op: 'download', source: repo.centre.source });
        break;
      case 'trust':
        void git.trust(projectId, failure.subject ?? repo.view.path);
        break;
      case 'refresh':
        repo.dismiss();
        void repo.refresh();
        break;
      case 'none':
        break;
    }
  }

  /** What git printed, in its dialog. */
  showOutput(): void {
    const { failed, repo } = this.#facts();
    if (!failed) return;
    const { failure, op } = failed;
    gitDialogs.open({
      kind: 'output',
      repo,
      op: failure.op,
      of: op,
      hook: failureCode(failure.code) === 'hookFailed',
    });
  }
}
