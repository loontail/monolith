import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitApi, GitEvent, RepoDetail, RepoList as Listed, RepoView } from './api';
import type { Repo } from './compat';
import { change, fakeGitApi, ok, refused, repoBrief, repoDetail, repoList, repoView } from './fake';
import { GitStore } from './store.svelte';

const detail = (oid = 'h1', changed = 0): RepoDetail => {
  const files = Array.from({ length: changed }, (_, n) => change(`${n}.txt`));
  const head = { kind: 'branch' as const, branch: 'main', oid, label: 'main' };
  return repoDetail({ files, brief: repoBrief({ head, changed: changed > 0 }) });
};

const repo = (id: string): RepoView =>
  repoView({ id, key: id, path: `C:\\p\\${id}`, name: id, rel: id, kind: 'nested' });

interface Fake {
  api: GitApi;
  calls: string[];
  hooks: { name: string; path: string; sha: string }[];
  trusted: boolean;
  list: Listed;
  /** What each watch takes. */
  watches: ((e: GitEvent) => void)[];
  /** The look goes on behind the first answer. */
  scanning: boolean;
}

const channel = () => ({ onmessage: () => {} }) as never;

function fake(repos: RepoView[]): Fake {
  const f: Fake = {
    api: fakeGitApi(),
    calls: [],
    hooks: [],
    trusted: true,
    list: repoList({ repos }),
    watches: [],
    scanning: false,
  };
  f.api = fakeGitApi({
    gitRepos: () => {
      f.calls.push('repos');
      return ok({ ...structuredClone(f.list), scanning: f.scanning });
    },
    gitRepo: (id: string, level: string) => {
      f.calls.push(`${level} ${id}`);
      return ok(detail('h1', f.calls.filter((c) => c === `files ${id}`).length > 1 ? 1 : 0));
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
      return ok({ commit: 'h2', detail: detail('h2') });
    },
    gitStage: (_id: string, paths: string[]) => {
      f.calls.push(`stage ${paths.join(',')}`);
      return refused('gitBusy', 'index.lock');
    },
    gitWatch: (_project: string, on: { onmessage: (e: GitEvent) => void }) => {
      f.calls.push('watch');
      f.watches.push((e) => on.onmessage(e));
      return ok(f.watches.length);
    },
    gitUnwatch: (id: number) => {
      f.calls.push(`unwatch ${id}`);
      f.watches[id - 1] = () => {};
      return ok(null);
    },
  });
  return f;
}

const store = (f: Fake, over: object = {}) => new GitStore({ api: f.api, channel, ...over });

describe('GitStore (W4-04)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('reads a changed checkout once at a time, however many reports come', async () => {
    const f = fake([repo('a'), repo('b')]);
    const git = store(f);
    await git.refresh('p');
    const release = git.attach('p');
    await vi.runAllTimersAsync();
    const heard = f.watches.at(-1) as (e: GitEvent) => void;
    let free: () => void = () => {};
    const held = new Promise<void>((resolve) => (free = resolve));
    const read = f.api.gitRepo;
    f.api.gitRepo = async (id, level) => {
      if (id === 'a') await held;
      return read(id, level);
    };
    const before = git.statusReads;
    for (let i = 0; i < 200; i++) heard({ kind: 'changed', repo: 'a', what: ['workTree'] });
    heard({ kind: 'changed', repo: 'b', what: ['index'] });
    await vi.runAllTimersAsync();
    expect(git.statusReads - before, 'one of each').toBe(2);
    free();
    await vi.runAllTimersAsync();
    expect(git.statusReads - before, 'and one more for what came meanwhile').toBe(3);
    expect(git.list('p')?.repos.map((r) => r.status?.total)).toEqual([1, 1]);
    release();
    expect(f.calls).toContain('unwatch 2');
    heard({ kind: 'changed', repo: 'a', what: ['head'] });
    await vi.runAllTimersAsync();
    expect(git.statusReads - before).toBe(3);
  });

  it('reads the log again only when a commit or a ref may have moved', async () => {
    const f = fake([repo('a')]);
    const git = store(f);
    await git.refresh('p');
    git.attach('p');
    await vi.runAllTimersAsync();
    const heard = f.watches.at(-1) as (e: GitEvent) => void;
    const at = git.revision('p');
    for (const what of ['workTree', 'index', 'op', 'config'] as const)
      heard({ kind: 'changed', repo: 'a', what: [what] });
    await vi.runAllTimersAsync();
    expect(git.revision('p')).toBe(at);
    for (const what of ['head', 'refs', 'stash', 'fetch'] as const)
      heard({ kind: 'changed', repo: 'a', what: ['index', what] });
    await vi.runAllTimersAsync();
    expect(git.revision('p')).toBe(at + 4);
  });

  it('takes the list when the look through the folder is done', async () => {
    const f = fake([repo('a')]);
    f.scanning = true;
    const git = store(f);
    const refreshed = git.refresh('p');
    await vi.advanceTimersByTimeAsync(50);
    expect(git.list('p')).toBeNull();
    const heard = f.watches[0] as (e: GitEvent) => void;
    heard({ kind: 'repos', list: { ...f.list, repos: [repo('a')], scanning: true } });
    await vi.advanceTimersByTimeAsync(50);
    expect(git.list('p'), 'another look goes on').toBeNull();
    heard({ kind: 'repos', list: { ...f.list, repos: [repo('a'), repo('b')] } });
    await refreshed;
    expect(git.list('p')?.repos.map((r) => r.id)).toEqual(['a', 'b']);
    expect(f.calls).toContain('unwatch 1');
    // While a view shows, a repository that comes is taken as it is heard of.
    git.attach('p');
    await vi.runAllTimersAsync();
    f.watches[1]?.({ kind: 'repos', list: { ...f.list, repos: [repo('c')] } });
    await vi.runAllTimersAsync();
    expect(git.list('p')?.repos.map((r) => r.id)).toEqual(['c']);
  });

  it('commits at once when no hook is present', async () => {
    const f = fake([repo('a')]);
    const git = store(f);
    await git.refresh('p');
    const r = git.list('p')?.repos[0] as Repo;
    const rev = git.revision('p');
    expect(await git.commit('p', r, 'msg', false)).toBe(true);
    expect(f.calls).toContain('commit msg []');
    expect(git.prompt).toBeNull();
    expect(git.list('p')?.repos[0]?.status?.head).toBe('h2');
    expect(git.revision('p')).toBeGreaterThan(rev);
  });

  it('names present hooks in a dialog and runs them only from its button, after trust', async () => {
    const f = fake([repo('a')]);
    f.hooks = [{ name: 'pre-commit', path: 'C:\\p\\.githooks\\pre-commit', sha: 'e'.repeat(64) }];
    f.trusted = false;
    const asked: string[] = [];
    const git = store(f, {
      askTrust: (projectId: string, _w: unknown, resume: () => Promise<unknown>) => {
        asked.push(projectId);
        f.trusted = true;
        void resume();
      },
    });
    await git.refresh('p');
    const r = git.list('p')?.repos[0] as Repo;
    const pending = git.commit('p', r, 'msg', false);
    await vi.runAllTimersAsync();
    expect(git.prompt?.hooks.map((h) => h.name)).toEqual(['pre-commit']);
    expect(git.prompt?.trusted).toBe(false);
    // Not trusted: the button does nothing; nothing was committed.
    await git.confirmPrompt();
    expect(f.calls.some((c) => c.startsWith('commit'))).toBe(false);
    git.reviewTrust();
    await vi.runAllTimersAsync();
    expect(asked).toEqual(['p']);
    expect(git.prompt?.trusted).toBe(true);
    await git.confirmPrompt();
    expect(await pending).toBe(true);
    // The click confirms the hook as the dialog showed it: by what it holds.
    expect(f.calls).toContain(`commit msg [${'e'.repeat(64)}]`);
    expect(git.prompt).toBeNull();
  });

  it('a cancelled dialog runs nothing', async () => {
    const f = fake([repo('a')]);
    f.hooks = [{ name: 'pre-commit', path: 'x', sha: 'e'.repeat(64) }];
    const git = store(f);
    await git.refresh('p');
    const pending = git.commit('p', git.list('p')?.repos[0] as Repo, 'msg', false);
    await vi.runAllTimersAsync();
    git.cancelPrompt();
    expect(await pending).toBe(false);
    expect(f.calls.some((c) => c.startsWith('commit'))).toBe(false);
  });

  it('keeps a busy index as a failure with Retry, never retried by itself', async () => {
    const f = fake([repo('a')]);
    const git = store(f);
    await git.refresh('p');
    const r = git.list('p')?.repos[0] as Repo;
    expect(await git.stage('p', r, ['x.txt'])).toBe(false);
    const failure = git.failures[r.id];
    expect(failure?.error.code).toBe('gitBusy');
    expect(failure?.retry).not.toBeNull();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(f.calls.filter((c) => c.startsWith('stage'))).toHaveLength(1);
    await failure?.retry?.();
    expect(f.calls.filter((c) => c.startsWith('stage'))).toHaveLength(2);
  });

  it('lists a project once and says whether it holds a repository', async () => {
    const f = fake([repo('a')]);
    const git = store(f);
    expect(git.hasRepos('p')).toBe(false);
    await vi.runAllTimersAsync();
    expect(git.hasRepos('p')).toBe(true);
    await git.ensure('p');
    expect(f.calls.filter((c) => c === 'repos')).toHaveLength(1);
    expect(git.repo('p', 'C:\\P\\A')?.id).toBe('a');
    expect(git.changeCount('p')).toBe(0);
  });

  it('knows a file in conflict by its deepest repository, in any case of its path', async () => {
    const f = fake([repo('a'), repoView({ id: 'b', key: 'b', path: 'C:\\p\\a\\b', name: 'b', rel: 'a/b' })]);
    const files = (repoId: string) =>
      repoId === 'b'
        ? [change('src/lib.rs', { group: 'conflict', conflict: 'bothChanged' }), change('README.md')]
        : [change('b/src/lib.rs')];
    f.api.gitRepo = (id) => ok(repoDetail({ files: files(id), brief: repoBrief({ changed: true }) }));
    const git = store(f);
    await git.refresh('p');
    expect(git.conflicted('p', 'C:\\p\\a\\b\\src\\lib.rs')).toBe(true);
    expect(git.conflicted('p', 'c:\\P\\A\\B\\SRC\\LIB.RS')).toBe(true);
    expect(git.conflicted('p', 'C:\\p\\a\\b\\README.md')).toBe(false);
    expect(git.conflicted('p', 'C:\\p\\a\\b\\src\\main.rs')).toBe(false);
    expect(git.conflicted('p', 'C:\\elsewhere\\lib.rs')).toBe(false);
    expect(git.conflicted(null, 'C:\\p\\a\\b\\src\\lib.rs')).toBe(false);
  });

  it('makes a repository on the click, and lists what is there then', async () => {
    const f = fake([]);
    const git = store(f);
    await git.refresh('p');
    const at = git.revision('p');
    f.api.gitInit = (project) => {
      f.calls.push(`init ${project}`);
      return ok(repoList({ repos: [repo('a')] }));
    };
    expect(await git.createRepository('p')).toBeNull();
    expect(f.calls).toContain('init p');
    expect(git.list('p')?.repos.map((r) => r.id)).toEqual(['a']);
    expect(git.revision('p')).toBeGreaterThan(at);
    f.api.gitInit = () => refused('invalid', 'this folder is in a repository already');
    expect((await git.createRepository('p'))?.message).toBe('this folder is in a repository already');
  });
});
