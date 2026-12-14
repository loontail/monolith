// Where an operation shows: on the pill or the node it was started from, the clouds of what reads a
// remote; how far it is as one figure that only grows; what a fetch brought; and the live state a
// pill or a node reads while it runs, failed, or for a moment after it went well.

import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GitFailure, GitOp, LocalRef } from './api';
import { behindMore, overall, spotsOf } from './live';
import { LIVE_DONE_MS, RepoLive, type LiveFacts } from './live.svelte';
import { RunningOp } from './ops.svelte';

const HEAD = { branch: 'main', oid: 'h1' };
const local = (name: string, behind = 0): LocalRef => ({
  name,
  oid: `${name}-oid`,
  current: name === 'main',
  upstream: `origin/${name}`,
  ahead: 0,
  behind,
  gone: false,
  worktree: null,
});

describe('where an operation shows', () => {
  it('a switch on the pill clicked, a remote’s branch ending as its local one, a commit on its node', () => {
    expect(spotsOf({ op: 'switch', to: { kind: 'local', name: 'task/a' } }, HEAD)).toEqual({
      at: [{ kind: 'ref', full: 'refs/heads/task/a' }],
      done: [{ kind: 'ref', full: 'refs/heads/task/a' }],
      how: 'pill',
    });
    expect(spotsOf({ op: 'switch', to: { kind: 'remote', remote: 'origin', name: 'x' } }, HEAD)).toEqual({
      at: [{ kind: 'ref', full: 'refs/remotes/origin/x' }],
      done: [{ kind: 'ref', full: 'refs/heads/x' }],
      how: 'pill',
    });
    expect(spotsOf({ op: 'switch', to: { kind: 'commit', id: 'c9' } }, HEAD).at).toEqual([
      { kind: 'commit', id: 'c9' },
    ]);
    expect(spotsOf({ op: 'switch', to: { kind: 'pr', remote: 'origin', number: 3 } }, HEAD).at).toEqual([]);
  });

  it('what reaches a remote in the clouds: a fetch in every pill’s, a push and a pull in HEAD’s', () => {
    expect(spotsOf({ op: 'fetch', remote: null }, HEAD)).toMatchObject({
      at: [{ kind: 'clouds', remote: null }],
      how: 'cloud',
    });
    expect(spotsOf({ op: 'push' }, HEAD)).toMatchObject({
      at: [{ kind: 'ref', full: 'refs/heads/main' }],
      how: 'cloud',
    });
    expect(spotsOf({ op: 'pull' }, { branch: null, oid: 'h1' }).at).toEqual([]);
    expect(spotsOf({ op: 'branchPush', name: 'b' }, HEAD).how).toBe('cloud');
  });

  it('merge and rebase on HEAD’s branch, picks and resets on their commits, what goes away paler', () => {
    expect(spotsOf({ op: 'rebase', onto: 'main' }, { branch: 'task', oid: 'h' }).at).toEqual([
      { kind: 'ref', full: 'refs/heads/task' },
    ]);
    expect(spotsOf({ op: 'merge', name: 'x' }, { branch: null, oid: 'h' }).at).toEqual([
      { kind: 'commit', id: 'h' },
    ]);
    expect(spotsOf({ op: 'cherryPickMany', commits: ['a', 'b'] }, HEAD).at).toEqual([
      { kind: 'commit', id: 'a' },
      { kind: 'commit', id: 'b' },
    ]);
    expect(spotsOf({ op: 'reset', commit: 'c', mode: 'soft' }, HEAD).at).toEqual([
      { kind: 'commit', id: 'c' },
    ]);
    expect(spotsOf({ op: 'branchDelete', name: 'old' }, HEAD)).toEqual({
      at: [{ kind: 'ref', full: 'refs/heads/old' }],
      done: [],
      how: 'leave',
    });
  });

  it('what makes a name rings on the new one; a stash on the changes, then on the newest stash', () => {
    expect(spotsOf({ op: 'branchCreate', name: 'n', start: null, switch: true }, HEAD)).toEqual({
      at: [{ kind: 'commit', id: 'h1' }],
      done: [{ kind: 'ref', full: 'refs/heads/n' }],
      how: 'pill',
    });
    expect(spotsOf({ op: 'tagCreate', name: 'v1', commit: 'c' }, HEAD).done).toEqual([
      { kind: 'ref', full: 'refs/tags/v1' },
    ]);
    expect(spotsOf({ op: 'stashPush', staged: false }, HEAD)).toEqual({
      at: [{ kind: 'work' }],
      done: [{ kind: 'newStash' }],
      how: 'pill',
    });
  });

  it('nothing for what has no place of its own: the card says it', () => {
    for (const op of [
      { op: 'commit', message: 'm', amend: false, skipHooks: false },
      { op: 'remoteAdd', name: 'up', address: 'x' },
      { op: 'stage', paths: ['a'] },
    ] as GitOp[])
      expect(spotsOf(op, HEAD).at).toEqual([]);
  });
});

describe('how far', () => {
  it('a fetch’s phases are parts of the whole; a switch’s one phase is the whole', () => {
    const fetch: GitOp = { op: 'fetch', remote: null };
    expect(overall(fetch, 'Counting objects', 100)).toBe(5);
    expect(overall(fetch, 'Receiving objects', 50)).toBe(45);
    expect(overall(fetch, 'Resolving deltas', 100)).toBe(95);
    expect(overall({ op: 'push' }, 'Writing objects', 50)).toBe(55);
    expect(overall({ op: 'switch', to: { kind: 'local', name: 'x' } }, 'Updating files', 30)).toBe(30);
    expect(overall(fetch, null, null)).toBeNull();
  });
});

describe('what a fetch brought', () => {
  it('counts the commits each branch is behind more than before, and only those', () => {
    const more = behindMore(
      [local('main'), local('b', 1), local('c', 2)],
      [local('main', 2), local('b', 1), local('c', 0), local('new', 4)],
    );
    expect([...more]).toEqual([['main', 2]]);
  });
});

describe('the live state', () => {
  afterEach(() => vi.useRealTimers());

  function liveOf(facts: Partial<LiveFacts>) {
    const state = $state<{ -readonly [K in keyof LiveFacts]: LiveFacts[K] }>({
      running: [],
      failure: null,
      head: HEAD,
      locals: [],
      ...facts,
    });
    return { state, live: new RepoLive(() => state) };
  }
  const failure: GitFailure = {
    code: 'indexLocked',
    subject: null,
    files: [],
    line: '',
    output: false,
    op: 1,
  };

  it('a pill shows what runs on it with how far the whole is, never less than it was', () => {
    const run = new RunningOp({ op: 'push' });
    const { state, live } = liveOf({});
    live.begun(run);
    state.running = [run];
    run.phase = 'Writing objects';
    run.percent = 50;
    expect(live.pill(['refs/heads/main'], 'main', ['origin'])).toMatchObject({
      state: 'running',
      how: 'cloud',
      percent: 55,
    });
    run.phase = 'Counting objects';
    run.percent = 10;
    expect(live.pill(['refs/heads/main'], 'main', ['origin'])).toMatchObject({ percent: 55 });
    expect(live.pill(['refs/heads/other'], 'other', ['origin'])).toBeNull();
  });

  it('a fetch turns the clouds of every pill on a remote, with no figure; one off any remote not', () => {
    const run = new RunningOp({ op: 'fetch', remote: null });
    run.percent = 40;
    run.phase = 'Receiving objects';
    const { state, live } = liveOf({});
    live.begun(run);
    state.running = [run];
    expect(live.pill(['refs/remotes/origin/x'], null, ['origin'])).toMatchObject({
      how: 'cloud',
      percent: null,
    });
    expect(live.pill(['refs/heads/solo'], 'solo', [])).toBeNull();
  });

  it('a failure stays on its place until it is closed; success shows for a moment, then nothing', () => {
    vi.useFakeTimers();
    const op: GitOp = { op: 'switch', to: { kind: 'local', name: 'x' } };
    const run = new RunningOp(op);
    const { state, live } = liveOf({});
    live.begun(run);
    state.failure = { failure, op };
    expect(live.pill(['refs/heads/x'], 'x', [])).toMatchObject({ state: 'failed', failure });
    state.failure = null;
    live.ended(run, { kind: 'done', detail: null, note: null, refsMoved: true } as never);
    expect(live.pill(['refs/heads/x'], 'x', [])).toMatchObject({ state: 'done', news: null });
    vi.advanceTimersByTime(LIVE_DONE_MS);
    expect(live.pill(['refs/heads/x'], 'x', [])).toBeNull();
  });

  it('a fetch that went well shows on the branches it brought commits for, alone', () => {
    const run = new RunningOp({ op: 'fetch', remote: null });
    const { state, live } = liveOf({ locals: [local('main'), local('b')] });
    live.begun(run);
    state.locals = [local('main', 2), local('b')];
    live.ended(run, { kind: 'done', detail: null, note: null, refsMoved: true } as never);
    expect(live.pill(['refs/heads/main'], 'main', ['origin'])).toMatchObject({ state: 'done', news: 2 });
    expect(live.pill(['refs/heads/b'], 'b', ['origin'])).toBeNull();
  });

  it('a node shows what runs on its commit; what a place shows, the first of them holds the popup', () => {
    const op: GitOp = { op: 'reset', commit: 'c1', mode: 'soft' };
    const run = new RunningOp(op);
    run.id = 4;
    run.cancellable = true;
    const { state, live } = liveOf({});
    live.begun(run);
    state.running = [run];
    expect(live.node('c1')).toMatchObject({ state: 'running' });
    expect(live.node('c2')).toBeNull();
    expect([live.shown(op), live.stoppable]).toEqual([false, null]);
    const [a, b] = [{}, {}];
    const leaveA = live.show(op, a);
    const leaveB = live.show(op, b);
    expect([live.shown(op), live.holds(op, a), live.holds(op, b), live.stoppable]).toEqual([
      true,
      true,
      false,
      run,
    ]);
    leaveA();
    expect(live.holds(op, b)).toBe(true);
    leaveB();
    expect(live.shown(op)).toBe(false);
  });
});

describe('the stylesheet', () => {
  it('shows what an operation brought as long as the state does', () => {
    const sheet = readFileSync(
      new URL('../../../../../packages/design-system/src/styles/tokens.css', import.meta.url),
      'utf8',
    );
    expect(Number(/--motion-told: (\d+)ms;/u.exec(sheet)?.[1])).toBe(LIVE_DONE_MS);
  });
});
