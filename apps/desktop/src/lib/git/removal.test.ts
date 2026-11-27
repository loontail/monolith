// A worktree Monolith did not make (docs/design/redesign/git.md 2.9): the core always asks with its
// checks first, as `ops.rs` `worktree_remove` does; Remove answers them only when they are what the
// dialog showed.

import { describe, expect, it } from 'vitest';
import type { GitOp, OpAnswer, OpResult, RemovalCheck } from './api';
import { fakeGitApi, ok, repoDetail, repoView } from './fake';
import { GitOps } from './ops.svelte';
import { removeListed } from './removal';
import { RepoState } from './repo.svelte';
import { GitStorage } from './storage';

const PATH = 'C:\\src\\atlas-cli';

const checks = (over: Partial<RemovalCheck> = {}): RemovalCheck => ({
  path: PATH,
  branch: 'cli/fix',
  worktree: null,
  checks: [
    { id: 'changes', state: 'ok', count: 0, items: [], detail: null },
    { id: 'outsideSessions', state: 'unknown', count: 0, items: [], detail: null },
  ],
  canRemove: true,
  needsConfirm: ['outsideSessions'],
  cliWorktrees: [],
  ...over,
});

/** A core that asks with `now` and removes on a yes. */
function core(now: () => RemovalCheck) {
  const calls: { op: GitOp; answer: OpAnswer | null }[] = [];
  const api = fakeGitApi({
    gitOp: (_repo, op, answer) => {
      calls.push({ op, answer });
      const result: OpResult =
        answer?.kind === 'yes'
          ? { kind: 'done', detail: repoDetail(), refsMoved: true, note: null }
          : { kind: 'need', need: { kind: 'worktreeChecks', ...now() } };
      return ok(result);
    },
  });
  const storage = new GitStorage({ getItem: () => null, setItem: () => {} });
  const repo = new RepoState(repoView(), { api, ops: new GitOps({ api }), storage });
  return { repo, calls };
}

describe('removing a worktree Monolith did not make', () => {
  it('answers the checks the dialog showed, and the core removes it', async () => {
    const shown = checks();
    const { repo, calls } = core(() => checks());
    const r = await removeListed(repo, PATH, ['outsideSessions'], shown);
    expect(r).toEqual({ status: 'ok', data: null });
    expect(calls.map((c) => c.answer?.kind ?? null)).toEqual([null, 'yes']);
    expect(calls[1]?.op).toEqual({ op: 'worktreeRemove', path: PATH, confirmed: ['outsideSessions'] });
  });

  it('answers nothing when the checks found something else, and gives them back', async () => {
    const fresh = checks({
      checks: [{ id: 'changes', state: 'blocks', count: 1, items: ['a.rs'], detail: null }],
      canRemove: false,
      needsConfirm: [],
    });
    const { repo, calls } = core(() => fresh);
    const r = await removeListed(repo, PATH, ['outsideSessions'], checks());
    expect(r.status === 'ok' && r.data?.canRemove).toBe(false);
    expect(calls.map((c) => c.answer)).toEqual([null]);
  });

  it('answers nothing for a check the user did not tick', async () => {
    const { repo, calls } = core(() => checks());
    const r = await removeListed(repo, PATH, [], checks());
    expect(r.status).toBe('ok');
    expect(calls).toHaveLength(1);
  });
});
