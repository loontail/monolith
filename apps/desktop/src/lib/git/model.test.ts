import { describe, expect, it } from 'vitest';
import type { Commit, GitRef, Repo, RepoStatus } from './compat';
import { filterCommits, groupChanges, initials, orderRepos, refsByCommit, shortAge, within } from './model';

const status = (total: number): RepoStatus => ({
  branch: 'main',
  head: 'h',
  upstream: null,
  ahead: 0,
  behind: 0,
  files: [],
  total,
  staged: 0,
  unstaged: total,
  untracked: 0,
  conflicted: 0,
});

const repo = (id: string, path: string, extra: Partial<Repo> = {}): Repo => ({
  id,
  path,
  name: path.split('\\').pop() ?? id,
  rel: '',
  kind: 'nested',
  parent: null,
  worktree: null,
  status: status(0),
  error: null,
  errorDetail: null,
  ...extra,
});

describe('git model (W4-04)', () => {
  it('groups changes into conflicts, staged and unstaged, a file in two when both', () => {
    const g = groupChanges([
      { path: 'a.rs', from: null, code: 'M.' },
      { path: 'b.rs', from: null, code: 'MM' },
      { path: 'c.rs', from: null, code: '.D' },
      { path: 'n.rs', from: 'o.rs', code: 'R.' },
      { path: 'x.md', from: null, code: '??' },
      { path: 'k.rs', from: null, code: 'UU' },
    ]);
    expect(g.staged.map((c) => `${c.letter} ${c.path}`)).toEqual(['M a.rs', 'M b.rs', 'R n.rs']);
    expect(g.staged[2]?.from).toBe('o.rs');
    expect(g.unstaged.map((c) => `${c.letter} ${c.path}`)).toEqual(['M b.rs', 'D c.rs', 'U x.md']);
    expect(g.unstaged[2]?.untracked).toBe(true);
    expect(g.conflict.map((c) => c.path)).toEqual(['k.rs']);
  });

  it('orders the chat repository first, then changes, then the clean ones', () => {
    const root = repo('r', 'C:\\src\\app', { kind: 'root', status: status(0) });
    const wt = repo('w', 'C:\\dh\\worktrees\\cedar', { kind: 'worktree', parent: 'r', status: status(1) });
    const lib = repo('l', 'C:\\src\\app\\vendor\\lib', { status: status(2) });
    const tool = repo('t', 'C:\\src\\app\\tools', { status: status(0) });
    // A chat in the project folder: the root first, even when clean; its worktree under it.
    let o = orderRepos([root, wt, lib, tool], 'C:/src/app/src');
    expect(o.chatRepo).toBe('r');
    expect(o.open.map((e) => e.repo.id)).toEqual(['r', 'l']);
    expect(o.open[0]?.worktrees.map((w) => w.id)).toEqual(['w']);
    expect(o.clean.map((e) => e.repo.id)).toEqual(['t']);
    // A chat deeper, in the nested repository: the deepest one holds it.
    o = orderRepos([root, wt, lib, tool], 'C:\\src\\app\\vendor\\lib');
    expect(o.chatRepo).toBe('l');
    // A chat in the worktree: the worktree first, at the top level.
    o = orderRepos([root, wt, lib, tool], 'C:\\DH\\worktrees\\cedar');
    expect(o.open.map((e) => e.repo.id)).toEqual(['w', 'l']);
    expect(o.clean.map((e) => e.repo.id)).toEqual(['r', 't']);
    expect(o.clean[0]?.worktrees).toEqual([]);
    // No chat: changes first.
    o = orderRepos([root, lib], null);
    expect(o.open.map((e) => e.repo.id)).toEqual(['l']);
    expect(within('C:\\src\\app2', 'C:\\src\\app')).toBe(false);
  });

  it('lists refs by commit with the checked-out branch first and filters the log', () => {
    const ref = (short: string, kind: GitRef['kind'], commit: string, head = false): GitRef => ({
      name: `refs/x/${short}`,
      short,
      kind,
      commit,
      head,
      upstream: null,
      ahead: 0,
      behind: 0,
      gone: false,
      worktree: null,
    });
    const refs = refsByCommit([
      ref('v1', 'tag', 'aaa'),
      ref('origin/main', 'remote', 'aaa'),
      ref('main', 'branch', 'aaa', true),
      ref('feature', 'branch', 'bbb'),
    ]);
    expect(refs.get('aaa')?.map((r) => r.short)).toEqual(['main', 'origin/main', 'v1']);
    const commits: Commit[] = [
      { id: 'aaaa1111', parents: [], author: 'Ann Lee', time: 0, subject: 'Fix the parser' },
      { id: 'bbbb2222', parents: [], author: 'Bo', time: 0, subject: 'docs' },
    ];
    const byId = new Map([
      ['aaaa1111', refs.get('aaa') ?? []],
      ['bbbb2222', refs.get('bbb') ?? []],
    ]);
    expect(filterCommits(commits, byId, '')).toEqual([0, 1]);
    expect(filterCommits(commits, byId, 'PARSER')).toEqual([0]);
    expect(filterCommits(commits, byId, 'bo')).toEqual([1]);
    expect(filterCommits(commits, byId, 'bbbb')).toEqual([1]);
    expect(filterCommits(commits, byId, 'feat')).toEqual([1]);
    expect(filterCommits(commits, byId, 'zzz')).toEqual([]);
  });

  it('gives short ages and initials', () => {
    const now = 1_700_000_000_000;
    const s = now / 1000;
    expect(shortAge(s - 10, now)).toEqual({ key: 'git.age.now' });
    expect(shortAge(s - 600, now)).toEqual({ key: 'git.age.minutes', n: 10 });
    expect(shortAge(s - 7200, now)).toEqual({ key: 'git.age.hours', n: 2 });
    expect(shortAge(s - 100_000, now)).toEqual({ key: 'git.age.yesterday' });
    expect(shortAge(s - 3 * 86_400, now)).toEqual({ key: 'git.age.days', n: 3 });
    expect(shortAge(s - 30 * 86_400, now).key).toBe('git.age.date');
    expect(initials('Ann Marie Lee')).toBe('AL');
    expect(initials('bo')).toBe('B');
  });
});
