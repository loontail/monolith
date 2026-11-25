import { describe, expect, it } from 'vitest';
import type { CommitView, GitApi, GraphChunk, RefsView, RepoDetail, RepoList, RepoView } from './api';
import { detailsOf, listOf, readLog, refList, statusOf, tipsOf } from './compat';

const ok = <T>(data: T) => Promise.resolve({ status: 'ok' as const, data });

const entry = (path: string, over: object = {}) => ({
  path,
  from: null,
  group: 'unstaged',
  letter: 'M',
  untracked: false,
  conflict: null,
  ...over,
});

const detail = (files: object[], over: object = {}): RepoDetail =>
  ({
    brief: { head: { kind: 'branch', branch: 'main', oid: 'h' }, ahead: 2, behind: 1 },
    upstream: { name: 'origin/main' },
    files,
    total: files.length,
    truncated: false,
    ...over,
  }) as unknown as RepoDetail;

const repo = (id: string, over: Partial<RepoView> = {}): RepoView => ({
  id,
  key: id,
  path: `C:\\p\\${id}`,
  name: id,
  rel: id,
  kind: 'nested',
  parent: null,
  worktree: null,
  identity: null,
  brief: null,
  problem: null,
  ...over,
});

const refs = {
  locals: [
    {
      name: 'main',
      oid: 'c1',
      current: true,
      upstream: 'origin/main',
      ahead: 1,
      behind: null,
      gone: false,
      worktree: null,
    },
    {
      name: 'side',
      oid: 'c2',
      current: false,
      upstream: null,
      ahead: null,
      behind: null,
      gone: false,
      worktree: 'D:\\wt',
    },
  ],
  remotes: [
    {
      name: 'origin',
      head: 'main',
      branches: [{ name: 'main', full: 'refs/remotes/origin/main', oid: 'c0' }],
    },
  ],
  tags: [{ name: 'v1', oid: 'c0', annotated: true, at: null }],
  worktrees: [{ path: 'C:\\p', shown: true }],
  tips: [
    { oid: 'c1', kind: 'head', name: 'main', full: 'refs/heads/main' },
    { oid: 'c2', kind: 'worktree', name: 'side', full: 'refs/heads/side' },
    { oid: 'c0', kind: 'remote', name: 'origin/main', full: 'refs/remotes/origin/main' },
    { oid: 'c0', kind: 'tag', name: 'v1', full: 'refs/tags/v1' },
  ],
} as unknown as RefsView;

describe('the W4-04 shapes of the new reads', () => {
  it('a status has one entry per file with both letters', () => {
    const s = statusOf(
      detail([
        entry('c.txt', { group: 'conflict', letter: '!', conflict: 'deletedByThem' }),
        entry('b.txt', { group: 'staged', letter: 'M' }),
        entry('n.txt', { group: 'staged', letter: 'R', from: 'o.txt' }),
        entry('b.txt', { letter: 'D' }),
        entry('new.txt', { letter: 'A', untracked: true }),
      ]),
    );
    expect(s.files).toEqual([
      { path: 'c.txt', from: null, code: 'UD' },
      { path: 'b.txt', from: null, code: 'MD' },
      { path: 'n.txt', from: 'o.txt', code: 'R.' },
      { path: 'new.txt', from: null, code: '??' },
    ]);
    expect(s).toMatchObject({ branch: 'main', head: 'h', upstream: 'origin/main', ahead: 2, behind: 1 });
    expect([s.total, s.staged, s.unstaged, s.untracked, s.conflicted]).toEqual([4, 2, 1, 1, 1]);
    expect(statusOf(detail([entry('a')], { truncated: true, total: 9000 })).total).toBe(9000);
  });

  it('a list says what cannot be opened and reads the rest, a few at a time', async () => {
    let running = 0;
    let most = 0;
    const api = {
      gitRepo: async (id: string) => {
        most = Math.max(most, ++running);
        await Promise.resolve();
        running--;
        return id === 'bad'
          ? { status: 'error', error: { kind: 'refused', code: 'gitTimeout', message: 'too slow' } }
          : { status: 'ok', data: detail([entry('a')]) };
      },
    } as unknown as GitApi;
    const listed: RepoList = {
      folder: { state: 'ok' },
      repos: [
        ...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => repo(id)),
        repo('bad'),
        repo('secret', { problem: { kind: 'refused', reason: 'dataRoot' } }),
        repo('foreign', { problem: { kind: 'notTrusted', path: 'C:/p/foreign' } }),
      ],
      scanning: false,
      partial: false,
    };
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
    const of = (folder: RepoList['folder']) =>
      listOf({} as GitApi, { folder, repos: [], scanning: false, partial: false });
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
    const api = {
      gitRefs: () => ok(refs),
      gitGraph: (
        _: string,
        tips: string[],
        skip: number,
        limit: number,
        on: { onmessage: (c: GraphChunk) => void },
      ) => {
        asked = [tips, skip, limit];
        on.onmessage({ authors: [{ name: 'Pe', email: '' }], rows: [row('c1', 0)] });
        setTimeout(
          () => on.onmessage({ authors: [{ name: 'Ki', email: '' }], rows: [row('c0', 1), row('b', 0)] }),
          5,
        );
        return ok({ total: 3, more: true, ordered: true });
      },
    } as unknown as GitApi;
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
    const view = {
      id: 'c1',
      parents: [{ id: 'c0', subject: 'before' }],
      subject: 'The subject',
      body: 'The body',
      author: { name: 'Pe', email: 'pe@example.invalid' },
      at: 61_000,
      committer: null,
      committedAt: 62_000,
      files: [{ path: 'a', from: 'b', letter: 'R', added: 1, removed: 0 }],
      filesTruncated: false,
    } as unknown as CommitView;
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
