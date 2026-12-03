import { describe, expect, it } from 'vitest';
import { branchesOf, branchHere, branchName, mergeNames, namesOf } from './merge';

describe('the branches of a merge', () => {
  it('are read from git’s and the hosts’ messages', () => {
    const names = (from: string | null, into: string | null = null) => ({ from, into, summary: null });
    expect(namesOf("Merge branch 'task/portability'")).toEqual(names('task/portability'));
    expect(namesOf("Merge branch 'fix' into main")).toEqual(names('fix', 'main'));
    expect(namesOf("Merge branch 'fix' of github.com:o/r into main")).toEqual(names('fix', 'main'));
    expect(namesOf("Merge remote-tracking branch 'origin/main' into task/usage-ring")).toEqual(
      names('origin/main', 'task/usage-ring'),
    );
    expect(namesOf("Merge branch 'feature' into 'main'")).toEqual(names('feature', 'main'));
    expect(namesOf('Merge pull request #57 from sreed/task/git-hunks')).toEqual(names('task/git-hunks'));
    expect(namesOf('Merge main into task/usage-ring')).toEqual(names('main', 'task/usage-ring'));
    expect(namesOf('Merge task/portability')).toEqual(names('task/portability'));
    expect(namesOf('Fix the resize')).toEqual(names(null));
  });

  it('end at the name: what follows a colon is what the merge brought', () => {
    expect(
      namesOf(
        "Merge branch 'worktree-agent-ae6e7cf370904ce11': GitHub, GitLab and Bitbucket the only integrations",
      ),
    ).toEqual({
      from: 'worktree-agent-ae6e7cf370904ce11',
      into: null,
      summary: 'GitHub, GitLab and Bitbucket the only integrations',
    });
    expect(namesOf("Merge branch 'fix' into main: the resize, clamped")).toEqual({
      from: 'fix',
      into: 'main',
      summary: 'the resize, clamped',
    });
    expect(namesOf("Merge branch 'fix' of github.com:o/r: from the fork")).toEqual({
      from: 'fix',
      into: null,
      summary: 'from the fork',
    });
    expect(namesOf("Merge branch 'feature' into 'main': review fixes").summary).toBe('review fixes');
    expect(namesOf('Merge pull request #57 from sreed/task/git-hunks: Git hunks')).toMatchObject({
      from: 'task/git-hunks',
      summary: 'Git hunks',
    });
    expect(namesOf('Merge main into task/usage-ring: catch up')).toEqual({
      from: 'main',
      into: 'task/usage-ring',
      summary: 'catch up',
    });
    expect(namesOf('Merge task/portability: the plan')).toEqual({
      from: 'task/portability',
      into: null,
      summary: 'the plan',
    });
    // A colon with nothing after it says nothing more.
    expect(namesOf("Merge branch 'fix':  ").summary).toBeNull();
  });

  it('go into the branch whose tip the merge is, else whose own line has it', () => {
    const commits = [
      { id: 'm', parents: ['a', 'b'] },
      { id: 'a', parents: [] },
      { id: 'b', parents: [] },
    ];
    const tip = [{ name: 'main', oid: 'm', current: true }];
    expect(mergeNames('m', "Merge branch 'fix'", commits, tip)).toEqual({
      from: 'fix',
      into: 'main',
      summary: null,
    });
    expect(mergeNames('m', "Merge branch 'fix': what it brought", commits, tip)).toEqual({
      from: 'fix',
      into: 'main',
      summary: 'what it brought',
    });
    const above = [{ name: 'main', oid: 'top', current: true }];
    const line = [{ id: 'top', parents: ['m'] }, ...commits];
    expect(mergeNames('m', "Merge branch 'fix'", line, above).into).toBe('main');
    expect(mergeNames('m', 'Merged', commits, []).into).toBeNull();
  });

  it('are here while a local or a remote’s branch has the name', () => {
    const locals = [{ name: 'main' }];
    const remotes = [{ name: 'origin', branches: [{ name: 'task/usage-ring' }] }];
    expect(branchHere('main', locals, remotes)).toBe(true);
    expect(branchHere('origin/task/usage-ring', locals, remotes)).toBe(true);
    expect(branchHere('task/usage-ring', locals, remotes)).toBe(true);
    expect(branchHere('worktree-agent-5f3c9e21', locals, remotes)).toBe(false);
    expect(branchHere('upstream/main', locals, remotes)).toBe(false);
  });

  it('are named as the pills name them: a remote’s without its remote', () => {
    expect(branchName('origin/main', ['origin'])).toEqual({ name: 'main', remote: 'origin' });
    expect(branchName('task/x', ['origin'])).toEqual({ name: 'task/x', remote: null });
  });

  it('of an octopus are the ones git’s message names, and none where it names none', () => {
    expect(branchesOf("Merge branches 'task/a', 'task/b' and 'spike/c' into main")).toEqual([
      'task/a',
      'task/b',
      'spike/c',
    ]);
    expect(branchesOf("Merge branches 'a' and 'b'")).toEqual(['a', 'b']);
    expect(branchesOf("Merge remote-tracking branches 'origin/a' and 'origin/b'")).toEqual([
      'origin/a',
      'origin/b',
    ]);
    expect(branchesOf('Merge 14 branches')).toEqual([]);
    expect(branchesOf("Merge branch 'a'")).toEqual([]);
  });
});
