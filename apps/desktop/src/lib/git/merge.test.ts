import { describe, expect, it } from 'vitest';
import { branchName, mergeNames, namesOf } from './merge';

describe('the branches of a merge', () => {
  it('are read from git’s and the hosts’ messages', () => {
    expect(namesOf("Merge branch 'task/portability'")).toEqual({ from: 'task/portability', into: null });
    expect(namesOf("Merge branch 'fix' into main")).toEqual({ from: 'fix', into: 'main' });
    expect(namesOf("Merge branch 'fix' of github.com:o/r into main")).toEqual({ from: 'fix', into: 'main' });
    expect(namesOf("Merge remote-tracking branch 'origin/main' into task/usage-ring")).toEqual({
      from: 'origin/main',
      into: 'task/usage-ring',
    });
    expect(namesOf("Merge branch 'feature' into 'main'")).toEqual({ from: 'feature', into: 'main' });
    expect(namesOf('Merge pull request #57 from sreed/task/git-hunks')).toEqual({
      from: 'task/git-hunks',
      into: null,
    });
    expect(namesOf('Merge main into task/usage-ring')).toEqual({ from: 'main', into: 'task/usage-ring' });
    expect(namesOf('Merge task/portability')).toEqual({ from: 'task/portability', into: null });
    expect(namesOf('Fix the resize')).toEqual({ from: null, into: null });
  });

  it('go into the branch whose tip the merge is, else whose own line has it', () => {
    const commits = [
      { id: 'm', parents: ['a', 'b'] },
      { id: 'a', parents: [] },
      { id: 'b', parents: [] },
    ];
    const tip = [{ name: 'main', oid: 'm', current: true }];
    expect(mergeNames('m', "Merge branch 'fix'", commits, tip)).toEqual({ from: 'fix', into: 'main' });
    const above = [{ name: 'main', oid: 'top', current: true }];
    const line = [{ id: 'top', parents: ['m'] }, ...commits];
    expect(mergeNames('m', "Merge branch 'fix'", line, above).into).toBe('main');
    expect(mergeNames('m', 'Merged', commits, []).into).toBeNull();
  });

  it('are named as the pills name them: a remote’s without its remote', () => {
    expect(branchName('origin/main', ['origin'])).toEqual({ name: 'main', remote: 'origin' });
    expect(branchName('task/x', ['origin'])).toEqual({ name: 'task/x', remote: null });
  });
});
