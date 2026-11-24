import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FsChangeBatch } from '$lib/ipc/bindings';
import type { GitApi, Repo, RepoList, RepoStatus } from './api';
import { GitStore, MAX_WAIT_MS, SETTLE_MS } from './store.svelte';

const status = (over: Partial<RepoStatus> = {}): RepoStatus => ({
  branch: 'main',
  head: 'h1',
  upstream: null,
  ahead: 0,
  behind: 0,
  files: [],
  total: 0,
  staged: 0,
  unstaged: 0,
  untracked: 0,
  conflicted: 0,
  ...over,
});

const repo = (id: string): Repo => ({
  id,
  path: `C:\\p\\${id}`,
  name: id,
  rel: id,
  kind: 'nested',
  parent: null,
  worktree: null,
  status: status(),
  error: null,
  errorDetail: null,
});

const ok = <T>(data: T) => Promise.resolve({ status: 'ok' as const, data });

interface Fake {
  api: GitApi;
  calls: string[];
  hooks: { name: string; path: string }[];
  trusted: boolean;
  channels: { onmessage: (b: FsChangeBatch) => void }[];
}

function fake(repos: Repo[]): Fake {
  const f: Fake = { api: {} as GitApi, calls: [], hooks: [], trusted: true, channels: [] };
  const list: RepoList = {
    folder: 'C:\\p',
    repos,
    refused: null,
    refusedRepos: [],
    more: 0,
    partial: false,
    problem: null,
    problemDetail: null,
  };
  f.api = {
    gitRepos: () => {
      f.calls.push('repos');
      return ok(structuredClone(list));
    },
    gitStatus: (id: string) => {
      f.calls.push(`status ${id}`);
      return ok(status({ total: 1 }));
    },
    gitHooks: () => {
      f.calls.push('hooks');
      return ok({
        hooksDir: 'C:\\p\\.githooks',
        trustScope: 'project',
        trusted: f.trusted,
        worktreeId: null,
        writes: [{ write: 'commit', hooks: f.hooks }],
      });
    },
    gitCommit: (_id: string, message: string, _amend: boolean, hooks: string[]) => {
      f.calls.push(`commit ${message} [${hooks.join(',')}]`);
      return ok({ commit: 'h2', status: status({ head: 'h2' }) });
    },
    gitStage: (_id: string, paths: string[]) => {
      f.calls.push(`stage ${paths.join(',')}`);
      return Promise.resolve({
        status: 'error' as const,
        error: { kind: 'refused' as const, code: 'gitBusy', message: 'index.lock' },
      });
    },
    wsRoots: () =>
      ok([
        { id: 'root1', isFile: false },
        { id: 'root2', isFile: false },
      ]),
    wsWatch: () => {
      f.calls.push('watch');
      return ok(f.calls.length);
    },
    wsUnwatch: () => {
      f.calls.push('unwatch');
      return ok(null);
    },
  } as unknown as GitApi;
  return f;
}

describe('GitStore (W4-04)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('refreshes once for a burst of 200 change batches, not 200 times', async () => {
    const f = fake([repo('a'), repo('b')]);
    const store = new GitStore({
      api: f.api,
      channel: () => {
        const c: { onmessage: (b: FsChangeBatch) => void } = { onmessage: () => {} };
        f.channels.push(c);
        return c as never;
      },
    });
    await store.refresh('p');
    const release = store.attach('p');
    await vi.runAllTimersAsync();
    expect(f.channels).toHaveLength(2);
    const before = store.statusReads;
    // fake-claude edits 200 files, a batch every 10 ms (2 s in all).
    for (let i = 0; i < 200; i++) {
      store.changed('p', false, Date.now());
      await vi.advanceTimersByTimeAsync(10);
    }
    await vi.advanceTimersByTimeAsync(SETTLE_MS + 50);
    const reads = store.statusReads - before;
    // At most one refresh per MAX_WAIT_MS while the burst runs, plus the trailing one;
    // each refresh reads each of the 2 repositories once.
    expect(reads).toBeGreaterThanOrEqual(2);
    expect(reads).toBeLessThanOrEqual(2 * (Math.ceil(2000 / MAX_WAIT_MS) + 2));
    expect(store.list('p')?.repos[0]?.status?.total).toBe(1);
    release();
    expect(f.calls.filter((c) => c === 'unwatch')).toHaveLength(2);
    // After the last view: no refresh.
    store.changed('p', true);
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 2);
    expect(store.statusReads - before).toBe(reads);
  });

  it('commits at once when no hook is present', async () => {
    const f = fake([repo('a')]);
    const store = new GitStore({ api: f.api, channel: () => null });
    await store.refresh('p');
    const r = store.list('p')?.repos[0] as Repo;
    const rev = store.revision('p');
    expect(await store.commit('p', r, 'msg', false)).toBe(true);
    expect(f.calls).toContain('commit msg []');
    expect(store.prompt).toBeNull();
    expect(store.list('p')?.repos[0]?.status?.head).toBe('h2');
    expect(store.revision('p')).toBeGreaterThan(rev);
  });

  it('names present hooks in a dialog and runs them only from its button, after trust', async () => {
    const f = fake([repo('a')]);
    f.hooks = [{ name: 'pre-commit', path: 'C:\\p\\.githooks\\pre-commit' }];
    f.trusted = false;
    const asked: string[] = [];
    const store = new GitStore({
      api: f.api,
      channel: () => null,
      askTrust: (projectId, _w, resume) => {
        asked.push(projectId);
        f.trusted = true;
        void resume();
      },
    });
    await store.refresh('p');
    const r = store.list('p')?.repos[0] as Repo;
    const pending = store.commit('p', r, 'msg', false);
    await vi.runAllTimersAsync();
    expect(store.prompt?.hooks.map((h) => h.name)).toEqual(['pre-commit']);
    expect(store.prompt?.trusted).toBe(false);
    // Not trusted: the button does nothing; nothing was committed.
    await store.confirmPrompt();
    expect(f.calls.some((c) => c.startsWith('commit'))).toBe(false);
    store.reviewTrust();
    await vi.runAllTimersAsync();
    expect(asked).toEqual(['p']);
    expect(store.prompt?.trusted).toBe(true);
    await store.confirmPrompt();
    expect(await pending).toBe(true);
    expect(f.calls).toContain('commit msg [pre-commit]');
    expect(store.prompt).toBeNull();
  });

  it('a cancelled dialog runs nothing', async () => {
    const f = fake([repo('a')]);
    f.hooks = [{ name: 'pre-commit', path: 'x' }];
    const store = new GitStore({ api: f.api, channel: () => null });
    await store.refresh('p');
    const pending = store.commit('p', store.list('p')?.repos[0] as Repo, 'msg', false);
    await vi.runAllTimersAsync();
    store.cancelPrompt();
    expect(await pending).toBe(false);
    expect(f.calls.some((c) => c.startsWith('commit'))).toBe(false);
  });

  it('keeps a busy index as a failure with Retry, never retried by itself', async () => {
    const f = fake([repo('a')]);
    const store = new GitStore({ api: f.api, channel: () => null });
    await store.refresh('p');
    const r = store.list('p')?.repos[0] as Repo;
    expect(await store.stage('p', r, ['x.txt'])).toBe(false);
    const failure = store.failures[r.id];
    expect(failure?.error.code).toBe('gitBusy');
    expect(failure?.retry).not.toBeNull();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(f.calls.filter((c) => c.startsWith('stage'))).toHaveLength(1);
    await failure?.retry?.();
    expect(f.calls.filter((c) => c.startsWith('stage'))).toHaveLength(2);
  });

  it('lists a project once and says whether it holds a repository', async () => {
    const f = fake([repo('a')]);
    const store = new GitStore({ api: f.api, channel: () => null });
    expect(store.hasRepos('p')).toBe(false);
    await vi.runAllTimersAsync();
    expect(store.hasRepos('p')).toBe(true);
    await store.ensure('p');
    expect(f.calls.filter((c) => c === 'repos')).toHaveLength(1);
    expect(store.repo('p', 'C:\\P\\A')?.id).toBe('a');
    expect(store.changeCount('p')).toBe(0);
  });
});
