import { describe, expect, it } from 'vitest';
import type { ChangeEntry, GitResult, LocalRef, RepoDetail, RepoList, RepoView } from './api';
import { detailsOf, listOf, readAgain, readLog, refList, statusOf, tipsOf } from './compat';
import { groupChanges } from './model';
import {
  change,
  commitView,
  fakeGitApi,
  OID,
  ok,
  refsView,
  refused,
  repoBrief,
  repoDetail,
  repoList,
  repoView,
} from './fake';

const detail = (files: ChangeEntry[], over: Partial<RepoDetail> = {}): RepoDetail =>
  repoDetail({
    brief: repoBrief({ ahead: 2, behind: 1, upstream: true }),
    upstream: { name: 'origin/main', remote: 'origin', branch: 'main', gone: false },
    files,
    ...over,
  });

const repo = (id: string, over: Partial<RepoView> = {}): RepoView =>
  repoView({ id, key: id, path: `C:\\p\\${id}`, name: id, rel: id, kind: 'nested', ...over });

const local = (name: string, oid: string, over: Partial<LocalRef> = {}): LocalRef => ({
  name,
  oid,
  current: false,
  upstream: null,
  ahead: null,
  behind: null,
  gone: false,
  worktree: null,
  ...over,
});

const refs = refsView({
  locals: [
    local('main', 'c1', { current: true, upstream: 'origin/main', ahead: 1 }),
    local('side', 'c2', { worktree: 'D:\\wt' }),
  ],
  remotes: [
    {
      name: 'origin',
      head: 'main',
      branches: [{ name: 'main', full: 'refs/remotes/origin/main', oid: 'c0' }],
    },
  ],
  tags: [{ name: 'v1', oid: 'c0', annotated: true, at: null }],
  worktrees: [
    {
      path: 'C:\\p',
      name: 'p',
      branch: 'main',
      oid: 'c1',
      main: true,
      shown: true,
      locked: false,
      missing: false,
      origin: 'external',
      repo: 'r',
      worktreeId: null,
      chats: [],
    },
  ],
  tips: [
    { oid: 'c1', kind: 'head', name: 'main', full: 'refs/heads/main' },
    { oid: 'c2', kind: 'worktree', name: 'side', full: 'refs/heads/side' },
    { oid: 'c0', kind: 'remote', name: 'origin/main', full: 'refs/remotes/origin/main' },
    { oid: 'c0', kind: 'tag', name: 'v1', full: 'refs/tags/v1' },
  ],
});

describe('the W4-04 shapes of the new reads', () => {
  it('a status has one entry per file with both letters', () => {
    const s = statusOf(
      detail([
        change('c.txt', { group: 'conflict', letter: '!', conflict: 'deletedByThem' }),
        change('b.txt', { group: 'staged', letter: 'M' }),
        change('n.txt', { group: 'staged', letter: 'R', from: 'o.txt' }),
        change('b.txt', { letter: 'D' }),
        change('new.txt', { letter: 'A', untracked: true }),
      ]),
    );
    expect(s.files).toEqual([
      { path: 'c.txt', from: null, code: 'UD' },
      { path: 'b.txt', from: null, code: 'MD' },
      { path: 'n.txt', from: 'o.txt', code: 'R.' },
      { path: 'new.txt', from: null, code: '??' },
    ]);
    expect(s).toMatchObject({ branch: 'main', head: OID, upstream: 'origin/main', ahead: 2, behind: 1 });
    expect([s.total, s.staged, s.unstaged, s.untracked, s.conflicted]).toEqual([4, 2, 1, 1, 1]);
    expect(statusOf(detail([change('a')], { truncated: true, total: 9000 })).total).toBe(9000);
  });

  it('a file that is staged as deleted and still there is in both groups', () => {
    const s = statusOf(
      detail([
        change('a.txt', { group: 'staged', letter: 'D' }),
        change('a.txt', { letter: 'A', untracked: true }),
      ]),
    );
    expect(s.files).toEqual([
      { path: 'a.txt', from: null, code: 'D.' },
      { path: 'a.txt', from: null, code: '??' },
    ]);
    expect([s.total, s.staged, s.untracked]).toEqual([2, 1, 1]);
    const groups = groupChanges(s.files);
    expect(groups.staged.map((c) => c.letter)).toEqual(['D']);
    expect(groups.unstaged.map((c) => c.letter)).toEqual(['U']);
  });

  it('names that mean something to the page are files like any other', () => {
    const names = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '12', '3'];
    const s = statusOf(
      detail([
        ...names.map((name) => change(name, { letter: 'A', untracked: true })),
        change('__proto__', { group: 'staged', letter: 'R', from: 'x' }),
      ]),
    );
    expect(s.files.map((f) => f.path)).toEqual([...names, '__proto__']);
    expect(s.files.at(-1)).toEqual({ path: '__proto__', from: 'x', code: 'R.' });
    const plain: Record<string, unknown> = {};
    expect([plain.code, plain.from, plain.x]).toEqual([undefined, undefined, undefined]);
    for (const key in plain) expect.unreachable(key);
  });

  it('the work inside a submodule is its own row, at every level; a moved one is a change', () => {
    const dirty = change('lib', { submodule: { from: 'c1', to: 'c1', dirty: true } });
    const moved = change('ext', { submodule: { from: 'c1', to: 'c2', dirty: true } });
    expect(statusOf(detail([change('a'), dirty]))).toEqual(statusOf(detail([change('a')])));
    expect(statusOf(detail([moved, dirty]))).toMatchObject({
      files: [{ path: 'ext', from: null, code: '.M' }],
      total: 1,
      unstaged: 1,
    });
  });

  it('a read that ended with the last view is asked once more while its tab is there', async () => {
    let asked = 0;
    const cancelled = async (): Promise<GitResult<string>> =>
      asked++ ? await ok('it') : await refused('cancelled', 'ended');
    expect(await readAgain(cancelled, () => false)).toEqual(await ok('it'));
    asked = 0;
    expect((await readAgain(cancelled, () => true)).status).toBe('error');
    let other = 0;
    const failed = (): Promise<GitResult<string>> => {
      other++;
      return refused('gitTimeout', 'slow');
    };
    expect((await readAgain(failed, () => false)).status).toBe('error');
    expect(other).toBe(1);
  });

  it('a list says what cannot be opened and reads the rest, a few at a time', async () => {
    let running = 0;
    let most = 0;
    const api = fakeGitApi({
      gitRepo: async (id) => {
        most = Math.max(most, ++running);
        await Promise.resolve();
        running--;
        return id === 'bad' ? refused('gitTimeout', 'too slow') : ok(detail([change('a')]));
      },
    });
    const listed = repoList({
      repos: [
        ...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => repo(id)),
        repo('bad'),
        repo('secret', { problem: { kind: 'refused', reason: 'dataRoot' } }),
        repo('foreign', { problem: { kind: 'notTrusted', path: 'C:/p/foreign' } }),
      ],
    });
    const list = await listOf(api, listed);
    expect(most).toBe(4);
    expect(list.refusedRepos).toEqual([{ path: 'C:\\p\\secret', rel: 'secret', reason: 'dataRoot' }]);
    expect(list.repos.map((r) => r.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'bad', 'foreign']);
    expect(list.repos[0]?.status?.total).toBe(1);
    expect(list.repos[6]).toMatchObject({ status: null, error: 'gitTimeout', errorDetail: 'too slow' });
    expect(list.repos[7]).toMatchObject({ status: null, error: 'notTrusted' });
    expect(list.repos[7]?.errorDetail).toContain('another Windows user');
  });

  it('a folder without repositories says why', async () => {
    const of = (folder: RepoList['folder']) => listOf(fakeGitApi(), repoList({ folder, repos: [] }));
    expect(await of({ state: 'none' })).toMatchObject({ refused: null, problem: null });
    expect((await of({ state: 'refused', reason: 'denied' })).refused).toBe('denied');
    expect((await of({ state: 'missing' })).refused).toBe('unavailable');
    expect((await of({ state: 'gitMissing' })).problem).toContain('not installed');
    expect((await of({ state: 'gitTooOld', found: '2.30.0' })).problem).toContain('2.30.0');
    expect((await of({ state: 'broken', code: 'damaged', detail: 'bad config' })).problem).toContain(
      'bad config',
    );
    expect((await of({ state: 'bare' })).problem).toContain('bare');
  });

  it('refs are one list, and a scope starts from some of them', () => {
    const list = refList(refs);
    expect(list.map((r) => `${r.kind} ${r.short} ${r.commit}`)).toEqual([
      'branch main c1',
      'branch side c2',
      'remote origin/main c0',
      'tag v1 c0',
    ]);
    expect(list[0]).toMatchObject({ head: true, ahead: 1, behind: 0, worktree: 'C:\\p' });
    expect(list[1]).toMatchObject({ head: false, worktree: 'D:\\wt' });
    expect(tipsOf(refs, 'all')).toEqual(['c1', 'c2', 'c0']);
    expect(tipsOf(refs, 'local')).toEqual(['c1', 'c2']);
    expect(tipsOf(refs, 'head')).toEqual(['c1']);
  });

  it('a log is whole even when its last chunk comes after the answer', async () => {
    const row = (id: string, author: number) => ({ id, parents: [], author, at: 5_000, subject: id });
    let asked: unknown[] = [];
    const api = fakeGitApi({
      gitRefs: () => ok(refs),
      gitGraph: (_, tips, skip, limit, on) => {
        asked = [tips, skip, limit];
        on.onmessage({ authors: [{ name: 'Pe', email: '' }], rows: [row('c1', 0)] });
        setTimeout(
          () => on.onmessage({ authors: [{ name: 'Ki', email: '' }], rows: [row('c0', 1), row('b', 0)] }),
          5,
        );
        return ok({ total: 3, more: true, ordered: true });
      },
    });
    const log = await readLog('r', 'local', 3, api, () => ({ onmessage: () => {} }) as never);
    expect(asked).toEqual([['c1', 'c2'], 0, 3]);
    if (log.status !== 'ok') throw new Error('no log');
    expect(log.data.commits.map((c) => `${c.id} ${c.author} ${c.time}`)).toEqual([
      'c1 Pe 5',
      'c0 Ki 5',
      'b Pe 5',
    ]);
    expect(log.data).toMatchObject({ head: 'c1', branch: 'main', more: true });
  });

  it('a commit has its people and its whole message', () => {
    const view = commitView({
      parents: [{ id: 'c0', subject: 'before' }],
      subject: 'The subject',
      body: 'The body',
      at: 61_000,
      committedAt: 62_000,
      files: [change('a', { from: 'b', letter: 'R', added: 1, removed: 0 })],
    });
    expect(detailsOf(view)).toMatchObject({
      parents: ['c0'],
      author: 'Pe',
      authorTime: 61,
      committer: 'Pe',
      committerTime: 62,
      message: 'The subject\n\nThe body',
      files: [{ path: 'a', from: 'b', status: 'R', added: 1, removed: 0 }],
    });
    expect(detailsOf({ ...view, body: '' }).message).toBe('The subject');
    expect(detailsOf({ ...view, committer: { name: 'Ki', email: 'k' } }).committer).toBe('Ki');
  });
});
