// What the commit button of a checkout does and why it waits: the commit block draws it, and the Git
// tab's commit pane asks it so its Push is the quieter button while Commit is the one to press.

import { gitProfiles } from '$lib/git-profiles';
import type { RepoState } from '$lib/git/repo.svelte';
import { finishText } from '$lib/git/words';
import { i18n } from '$lib/i18n/index.svelte';

export interface CommitState {
  /**
   * What is in progress that the button finishes: a merge by its commit ("Commit and merge"), a
   * rebase, a pick, a revert or patches by Continue.
   */
  readonly finishes: string | null;
  /** The button goes on with what is in progress instead of committing. */
  readonly proceeds: boolean;
  /** Why the button cannot run: its tooltip. */
  readonly off: string | undefined;
}

/** Read in a reactive context: it follows the checkout's state, draft and profile. */
export function commitState(repo: RepoState): CommitState {
  const t = i18n.t;
  const { detail, groups, given } = repo;
  const op = detail?.op;
  const finishes = op ? (finishText(op) ?? null) : null;
  const proceeds = finishes !== null && op?.kind !== 'merge';
  const off = ((): string | undefined => {
    if (groups.conflicts.length > 0) return t(finishes ? 'git.commit.resolveFirst' : 'git.commit.conflicts');
    if (proceeds) return undefined;
    if (op && given !== null) return t('git.commit.nothing');
    // Git has no identity here: nobody to commit as until a profile is picked.
    if (gitProfiles.identityOf(repo)?.source === 'none') return t('gitProfiles.picker.choose');
    // A detached HEAD has no branch to push.
    if (repo.pushes && repo.head?.kind === 'detached') return t('git.why.noBranch');
    if (!detail) return t('git.commit.nothing');
    if (groups.staged.length === 0 && !repo.amend && op?.kind !== 'merge')
      return groups.changes.length > 0 ? t('git.commit.stage') : t('git.commit.nothing');
    if (repo.draft.trim() === '') return t('git.commit.write');
    return repo.canCommit ? undefined : t('git.commit.nothing');
  })();
  return { finishes, proceeds, off };
}
