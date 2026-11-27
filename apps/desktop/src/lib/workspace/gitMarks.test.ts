import { describe, expect, it, vi } from 'vitest';
import { change, fakeGitApi, ok, REPO_ID, repoDetail, repoList, repoView } from '$lib/git/fake';
import { GitOps } from '$lib/git/ops.svelte';
import { GitProjects } from '$lib/git/projects.svelte';
import { GitStorage } from '$lib/git/storage';
import { checkoutsAt, lookAt, marksOf } from './gitMarks';

const nested = repoView({
  id: 'b',
  key: 'c:\\src\\atlas\\b\\.git',
  name: 'b',
  rel: 'b',
  path: 'C:\\src\\atlas\\b',
});
const worktree = repoView({
  id: 'wt',
  key: 'c:\\src\\atlas-worktrees\\x',
  name: 'x',
  rel: 'C:\\src\\atlas-worktrees\\x',
  path: 'C:\\src\\atlas-worktrees\\x',
  kind: 'worktree',
});
const refusedOne = repoView({
  id: 'r',
  key: 'c:\\src\\atlas\\r\\.git',
  name: 'r',
  rel: 'r',
  path: 'C:\\src\\atlas\\r',
  kind: 'nested',
  problem: { kind: 'refused', reason: 'denied' },
});

function projectsWith(reads: string[]): GitProjects {
  const data = new Map<string, string>();
  return new GitProjects({
    ops: new GitOps(),
    storage: new GitStorage({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) }),
    api: fakeGitApi({
      gitRepos: () => ok(repoList({ repos: [repoView(), nested, worktree, refusedOne] })),
      gitRepo: (id) => {
        reads.push(id);
        return ok(
          repoDetail({
            files:
              id === 'b'
                ? [change('src/lib.rs')]
                : [
                    change('README.md', { group: 'staged' }),
                    change('b/', { letter: 'A', untracked: true, folder: true }),
                  ],
          }),
        );
      },
    }),
  });
}

describe('the tree’s marks from the Git area’s checkouts (files-editor.md 2.1)', () => {
  it('come from the checkouts that meet the tree’s folder', async () => {
    const git = projectsWith([]);
    await git.ensure('p1');
    // The project's folder: its own checkout and the one inside it; no worktree, nothing refused.
    expect(checkoutsAt(git, 'p1', 'C:\\src\\atlas')).toEqual([REPO_ID, 'b']);
    expect(checkoutsAt(git, 'p1', 'c:/SRC/atlas/')).toEqual([REPO_ID, 'b']);
    // A worktree's folder: that worktree.
    expect(checkoutsAt(git, 'p1', 'C:\\src\\atlas-worktrees\\x')).toEqual(['wt']);
    // A folder inside a checkout: the deepest one around it.
    expect(checkoutsAt(git, 'p1', 'C:\\src\\atlas\\docs')).toEqual([REPO_ID]);
    expect(checkoutsAt(git, 'p1', 'C:\\src\\atlas\\b\\src')).toEqual(['b']);
    expect(checkoutsAt(git, 'p1', 'D:\\elsewhere')).toEqual([]);
  });

  it('are read once a checkout, kept while the tree shows, and none before', async () => {
    const reads: string[] = [];
    const git = projectsWith(reads);
    await git.ensure('p1');
    const ids = checkoutsAt(git, 'p1', 'C:\\src\\atlas');
    expect(marksOf(git, ids).empty).toBe(true);
    const release = lookAt(git, ids);
    await vi.waitFor(() => expect(marksOf(git, ids).empty).toBe(false));
    const marks = marksOf(git, ids);
    expect(marks.letter('C:\\src\\atlas\\README.md')).toBe('M');
    expect(marks.letter('C:\\src\\atlas\\b\\src\\lib.rs')).toBe('M');
    expect(marks.folder('C:\\src\\atlas\\b')).toBe('changed');
    // The outer checkout lists the nested one as an untracked folder; inside it only the nested one speaks.
    expect(marks.letter('C:\\src\\atlas\\b\\Cargo.toml')).toBeNull();
    expect([...reads].sort()).toEqual([REPO_ID, 'b'].sort());
    release();
    release();
    expect(reads).toHaveLength(2);
  });
});
