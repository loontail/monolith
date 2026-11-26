// A worktree Monolith did not make, removed through Git (docs/design/redesign/git.md 2.9 "Remove
// worktree"): the core asks with its checks before it removes anything, and the click of Remove answers
// them only when they are those the dialog showed, ticked as the user ticked them.

import type { Result } from '$lib/runtime/types';
import { canRemove, sameRemoval } from '$lib/worktrees/model';
import type { RemovalCheck } from './api';
import { errorOf, failureOf } from './errors';
import type { RepoState } from './repo.svelte';

/** Removes the worktree at `path`; the checks again when they are others than those `shown`. */
export async function removeListed(
  repo: RepoState,
  path: string,
  confirmed: readonly string[],
  shown: RemovalCheck,
): Promise<Result<RemovalCheck | null>> {
  const fresh: RemovalCheck[] = [];
  const result = await repo.act({ op: 'worktreeRemove', path, confirmed: [...confirmed] }, (need) => {
    if (need.kind !== 'worktreeChecks') return null;
    if (sameRemoval(need, shown) && canRemove(need, confirmed)) return { kind: 'yes' };
    fresh.push(need);
    return 'dismiss';
  });
  if (fresh[0]) return { status: 'ok', data: fresh[0] };
  if (result?.kind === 'done') return { status: 'ok', data: null };
  const failure = result?.kind === 'failed' ? result.failure : failureOf(errorOf('cancelled'));
  // The dialog says why; the strip does not say it twice.
  if (result?.kind === 'failed') repo.dismiss();
  return { status: 'error', error: { kind: 'refused', code: failure.code, message: failure.line } };
}
