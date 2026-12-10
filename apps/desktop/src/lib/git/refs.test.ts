// The graph's pills: one a branch, with where it is; a branch here and on a remote at one commit is
// one pill, at two commits a pill at each; HEAD's branch first, tags last.

import { describe, expect, it } from 'vitest';
import type { LocalRef, RefsView, Tip, WorktreeRef } from './api';
import {
  hitOf,
  nameParts,
  chatsIn,
  chipFits,
  PILL_LEAST,
  refLabels,
  rowOfTip,
  splitRemote,
  syncOf,
  tipsByCommit,
  worktreeOfTip,
} from './refs';
import { refPill } from './words';

const at = 'a'.repeat(40);
const branch = (name: string, more: Partial<LocalRef> = {}): LocalRef => ({
  name,
  oid: at,
  current: false,
  upstream: null,
  ahead: null,
  behind: null,
  gone: false,
  worktree: null,
  ...more,
});
const worktree = (path: string, name: string | null): WorktreeRef => ({
  path,
  name: path.split('\\').at(-1) ?? '',
  branch: name,
  oid: at,
  main: false,
  shown: false,
  locked: false,
  missing: false,
  origin: 'cli',
  repo: null,
  worktreeId: null,
  chats: [],
});
const REFS = (): RefsView => ({
  locals: [
    branch('main', { current: true }),
    branch('side', { worktree: 'C:\\r\\.claude\\worktrees\\agent-a1' }),
  ],
  remotes: [
    { name: 'origin', head: 'main', branches: [{ name: 'main', full: 'refs/remotes/origin/main', oid: at }] },
    {
      name: 'team/fork',
      head: null,
      branches: [{ name: 'x/y', full: 'refs/remotes/team/fork/x/y', oid: at }],
    },
  ],
  tags: [{ name: 'v1', oid: at, annotated: false, at: null }],
  tagsMore: false,
  worktrees: [
    { ...worktree('C:\\r', 'main'), main: true, shown: true, origin: 'external' },
    worktree('C:\\r\\.claude\\worktrees\\agent-a1', 'side'),
  ],
  stashes: [],
  defaultBranch: 'main',
  recent: [],
  tips: [],
});
const local = (name: string, kind: Tip['kind'] = 'local'): Tip => ({
  oid: at,
  kind,
  name,
  full: `refs/heads/${name}`,
});
const remote = (name: string): Tip => ({ oid: at, kind: 'remote', name, full: `refs/remotes/${name}` });
const tag = (name: string): Tip => ({ oid: at, kind: 'tag', name, full: `refs/tags/${name}` });
const REMOTES = ['origin', 'team/fork'];

const labelsOf = (tips: Tip[], locals: LocalRef[] = []) =>
  refLabels(tipsByCommit(tips).get(at) ?? [], REMOTES, locals).map((l) => ({
    kind: l.kind,
    name: l.name,
    current: l.current,
    local: l.local,
    remotes: l.remotes,
    first: l.tips[0]?.full,
  }));

describe('the pills of a commit', () => {
  it("make one of a branch here and its remote's at this commit, one of each other remote's", () => {
    expect(labelsOf([remote('team/fork/main'), local('main', 'head'), remote('origin/main')])).toEqual([
      {
        kind: 'branch',
        name: 'main',
        current: true,
        local: true,
        remotes: ['origin'],
        first: 'refs/heads/main',
      },
      // Never two clouds on one pill: the other remote's branch is a pill of its own, its name without
      // the remote's.
      {
        kind: 'branch',
        name: 'main',
        current: false,
        local: false,
        remotes: ['team/fork'],
        first: 'refs/remotes/team/fork/main',
      },
    ]);
    // A branch that follows the fork's takes that one in.
    const follows = [branch('main', { current: true, upstream: 'team/fork/main' })];
    expect(
      labelsOf([remote('origin/main'), local('main', 'head'), remote('team/fork/main')], follows).map((l) => [
        l.name,
        l.local,
        l.remotes,
      ]),
    ).toEqual([
      ['main', true, ['team/fork']],
      ['main', false, ['origin']],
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

  it('say how a local branch stands with its upstream, where git counted it', () => {
    const [main, feature, remoteOnly, v1] = refLabels(
      [local('main', 'head'), remote('origin/main'), local('feature'), remote('origin/task/x'), tag('v1')],
      REMOTES,
    );
    if (!main || !feature || !remoteOnly || !v1) throw new Error('four labels');
    const locals = (more: Partial<LocalRef>) => [
      branch('main', { current: true, ...more }),
      branch('feature'),
    ];
    // Ahead and behind as git counted them, at one with it, and nothing counted where it is gone.
    const ahead = { upstream: 'origin/main', ahead: 2, behind: 0 };
    expect(syncOf(main, locals(ahead))).toEqual({ ahead: 2, behind: 0, upstream: 'origin/main' });
    expect(syncOf(main, locals({ ...ahead, ahead: 1, behind: 3 }))).toMatchObject({ ahead: 1, behind: 3 });
    expect(syncOf(main, locals({ ...ahead, ahead: 0 }))).toMatchObject({ ahead: 0, behind: 0 });
    // Without an upstream, a remote that has it at this commit: at one with that.
    expect(syncOf(main, locals({}))).toEqual({ ahead: 0, behind: 0, upstream: 'origin/main' });
    expect(syncOf(main, locals({ upstream: 'origin/main', gone: true }))).toMatchObject({ ahead: 0 });
    // Neither, a remote's branch alone, a tag: nothing to say.
    expect([syncOf(feature, locals({})), syncOf(remoteOnly, locals({})), syncOf(v1, locals({}))]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('have a tooltip only where it says more than the pill shows', () => {
    const [main, feature, remoteOnly, v1] = refLabels(
      [local('main', 'head'), remote('origin/main'), local('feature'), remote('origin/task/x'), tag('v1')],
      REMOTES,
    );
    if (!main || !feature || !remoteOnly || !v1) throw new Error('four labels');
    const tipOf = (label: typeof main, more: Partial<LocalRef> = {}, remotes = REMOTES) =>
      refPill(label, [branch('main', { current: true, ...more }), branch('feature')], remotes).tip;
    // A branch by its name alone, a tag, a branch at one with its remote's on the same pill: none.
    expect([tipOf(feature), tipOf(v1), tipOf(main)]).toEqual([undefined, undefined, undefined]);
    expect(tipOf(main, { upstream: 'origin/main', ahead: 0, behind: 0 })).toBeUndefined();
    // Ahead or behind, or following another branch than the pill's cloud: said, not the name again.
    expect(tipOf(main, { upstream: 'origin/main', ahead: 2, behind: 0 })).toBe('2 to push to origin/main');
    expect(tipOf(main, { upstream: 'team/fork/main', ahead: 0, behind: 0 })).toBe(
      'In sync with team/fork/main',
    );
    // A remote's branch alone: which remote, where there are several; with one the cloud says it.
    expect(tipOf(remoteOnly)).toBe('origin/task/x');
    expect(tipOf(remoteOnly, {}, ['origin'])).toBeUndefined();
  });

  it('keep a pill a few letters wide: beside it the chip that counts the others stands only where it leaves that', () => {
    // One other name: its chip is 30 px with the gap before it.
    expect(chipFits(Infinity, 1)).toBe(true);
    expect(chipFits(PILL_LEAST + 30, 1)).toBe(true);
    expect(chipFits(PILL_LEAST + 29, 1)).toBe(false);
    // Twelve others: a figure wider.
    expect(chipFits(PILL_LEAST + 30, 12)).toBe(false);
    expect(chipFits(PILL_LEAST + 37, 12)).toBe(true);
    // No other name, no chip.
    expect(chipFits(Infinity, 0)).toBe(false);
  });

  it('stand each for its row of the refs, which their menus and double clicks act on', () => {
    const refs = REFS();
    expect(rowOfTip(local('main', 'head'), refs)).toMatchObject({
      kind: 'local',
      key: 'local main',
      push: true,
    });
    expect(rowOfTip(local('side', 'worktree'), refs)).toMatchObject({ kind: 'local', label: 'side' });
    expect(rowOfTip(remote('team/fork/x/y'), refs)).toMatchObject({
      kind: 'remote',
      key: 'remote team/fork/x/y',
      remote: 'team/fork',
      branch: { name: 'x/y' },
    });
    expect(rowOfTip(tag('v1'), refs)).toMatchObject({ kind: 'tag', key: 'tag v1' });
    // Gone meanwhile, a detached HEAD, or no refs read yet: nothing to act on.
    expect(rowOfTip(local('gone'), refs)).toBeNull();
    expect(rowOfTip({ oid: at, kind: 'head', name: 'HEAD', full: 'HEAD' }, refs)).toBeNull();
    expect(rowOfTip(tag('v1'), null)).toBeNull();
    // A branch of another worktree is in that worktree; one of this checkout is in none.
    expect(worktreeOfTip(local('side', 'worktree'), refs.worktrees)?.path).toBe(
      'C:\\r\\.claude\\worktrees\\agent-a1',
    );
    expect(worktreeOfTip(local('main', 'head'), refs.worktrees)).toBeNull();
  });

  it('find the chats in a worktree: made for it, or of a project that is its folder', () => {
    const chat = (id: string, projectPath: string, worktreeId: string | null = null, archived = false) => ({
      session: { id, archived, worktreeId },
      projectPath,
    });
    const own: WorktreeRef = {
      ...worktree('C:\\r\\.monolith\\worktrees\\w1', 'monolith/w1'),
      worktreeId: 'w1',
      chats: [{ id: 'c1', title: 'One' }],
    };
    const chats = [
      chat('c1', 'C:\\r', 'w1'),
      chat('c2', 'C:\\r', 'w1'),
      chat('c3', 'C:\\r', 'w1', true),
      chat('c4', 'c:/r/.claude/worktrees/agent-a1/'),
      chat('c5', 'C:\\r'),
    ];
    expect(chatsIn(own, chats).map((c) => c.session.id)).toEqual(['c1', 'c2']);
    const cli = REFS().worktrees[1] as WorktreeRef;
    expect(chatsIn(cli, chats).map((c) => c.session.id)).toEqual(['c4']);
  });

  it('tell a remote branch from its remote by the remotes there are', () => {
    expect(splitRemote('team/fork/x/y', REMOTES)).toEqual({ remote: 'team/fork', branch: 'x/y' });
    expect(splitRemote('origin/main', REMOTES)).toEqual({ remote: 'origin', branch: 'main' });
    // A remote that is gone meanwhile: up to the first slash.
    expect(splitRemote('old/left', REMOTES)).toEqual({ remote: 'old', branch: 'left' });
  });
});

describe('what is typed in a row’s words', () => {
  it('stands where the filter finds it, whatever its case; nowhere while nothing is typed', () => {
    expect(hitOf('origin/task/usage-ring', ' Usage ')).toEqual([[12, 17]]);
    expect(hitOf('main', '')).toEqual([]);
    expect(hitOf('main', 'zzz')).toEqual([]);
  });
});

describe('a row’s name in parts', () => {
  const of = (parts: { text: string; muted: boolean; hit: boolean }[]) =>
    parts.map((p) => `${p.muted ? '~' : ''}${p.hit ? '*' : ''}${p.text}`);

  it('mutes a remote’s name before its branch’s and marks what is typed, across the two', () => {
    const label = 'origin/task/usage-ring';
    expect(of(nameParts(label, [], 7))).toEqual(['~origin/', 'task/usage-ring']);
    expect(of(nameParts(label, hitOf(label, 'usage'), 7))).toEqual(['~origin/', 'task/', '*usage', '-ring']);
    expect(of(nameParts(label, hitOf(label, 'gin/ta'), 7))).toEqual([
      '~ori',
      '~*gin/',
      '*ta',
      'sk/usage-ring',
    ]);
    expect(of(nameParts('main', [], 0))).toEqual(['main']);
  });

  it('leaves out a remote’s name under its heading', () => {
    const label = 'origin/task/usage-ring';
    expect(of(nameParts(label, hitOf(label, 'usage'), 7, 7))).toEqual(['task/', '*usage', '-ring']);
    expect(of(nameParts(label, hitOf(label, 'origin'), 7, 7))).toEqual(['task/usage-ring']);
  });
});
