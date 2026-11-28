// The graph's pills: one a branch, with where it is; a branch here and on a remote at one commit is
// one pill, at two commits a pill at each; HEAD's branch first, tags last.

import { describe, expect, it } from 'vitest';
import type { Tip } from './api';
import { refLabels, splitRemote, tipsByCommit } from './refs';

const at = 'a'.repeat(40);
const local = (name: string, kind: Tip['kind'] = 'local'): Tip => ({
  oid: at,
  kind,
  name,
  full: `refs/heads/${name}`,
});
const remote = (name: string): Tip => ({ oid: at, kind: 'remote', name, full: `refs/remotes/${name}` });
const tag = (name: string): Tip => ({ oid: at, kind: 'tag', name, full: `refs/tags/${name}` });
const REMOTES = ['origin', 'team/fork'];

const labelsOf = (tips: Tip[]) =>
  refLabels(tipsByCommit(tips).get(at) ?? [], REMOTES).map((l) => ({
    kind: l.kind,
    name: l.name,
    current: l.current,
    local: l.local,
    remotes: l.remotes,
    first: l.tips[0]?.full,
  }));

describe('the pills of a commit', () => {
  it('make one of a branch here and on its remotes', () => {
    expect(labelsOf([remote('origin/main'), local('main', 'head'), remote('team/fork/main')])).toEqual([
      {
        kind: 'branch',
        name: 'main',
        current: true,
        local: true,
        remotes: ['origin', 'team/fork'],
        first: 'refs/heads/main',
      },
    ]);
  });

  it('keep a branch that is only on a remote, and the tags, apart', () => {
    expect(labelsOf([tag('v1'), remote('origin/task/x'), local('feature')])).toEqual([
      {
        kind: 'branch',
        name: 'feature',
        current: false,
        local: true,
        remotes: [],
        first: 'refs/heads/feature',
      },
      {
        kind: 'branch',
        name: 'task/x',
        current: false,
        local: false,
        remotes: ['origin'],
        first: 'refs/remotes/origin/task/x',
      },
      { kind: 'tag', name: 'v1', current: false, local: false, remotes: [], first: 'refs/tags/v1' },
    ]);
  });

  it('say HEAD where it is detached, and a branch of another worktree', () => {
    const head: Tip = { oid: at, kind: 'head', name: 'HEAD', full: 'HEAD' };
    const labels = refLabels([head, local('side', 'worktree')], REMOTES);
    expect(labels.map((l) => [l.kind, l.name, l.worktree])).toEqual([
      ['head', 'HEAD', false],
      ['branch', 'side', true],
    ]);
  });

  it('tell a remote branch from its remote by the remotes there are', () => {
    expect(splitRemote('team/fork/x/y', REMOTES)).toEqual({ remote: 'team/fork', branch: 'x/y' });
    expect(splitRemote('origin/main', REMOTES)).toEqual({ remote: 'origin', branch: 'main' });
    // A remote that is gone meanwhile: up to the first slash.
    expect(splitRemote('old/left', REMOTES)).toEqual({ remote: 'old', branch: 'left' });
  });
});
