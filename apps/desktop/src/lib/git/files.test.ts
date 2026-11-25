// What the Git area gives the files of the editor (docs/design/redesign/git.md 5.1, 7.1): the marks of the
// tree with one read per repository, the repository of a tab's file, and the diff a tab shows.

import { describe, expect, it } from 'vitest';
import type { GitApi, RepoLevel } from './api';
import { change, fakeGitApi, ok, refused, repoDetail, repoList, repoView } from './fake';
import { GitOps } from './ops.svelte';
import { GitProjects } from './projects.svelte';
import { GitStorage } from './storage';

const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};
const memory = () => {
  const data = new Map<string, string>();
  return new GitStorage({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) });
};

const NAMES = ['atlas', 'web', 'billing-sdk', 'docs-site', 'proto', 'infra'];
const SIX = NAMES.map((name, i) =>
  repoView({
    id: `r${i}`,
    key: `k${i}`,
    name,
    rel: i === 0 ? '' : name,
    path: i === 0 ? 'C:\\src\\atlas' : `C:\\src\\atlas\\${name}`,
    kind: i === 0 ? 'root' : 'nested',
  }),
);

function projects(api: Partial<GitApi>) {
  const full = fakeGitApi(api);
  return new GitProjects({
    api: full,
    ops: new GitOps({ api: full }),
    storage: memory(),
    rootOf: async (target) => (target.base === 'gone' ? null : { id: 'root1' }),
  });
}

describe('marks of the tree (5.1)', () => {
  it('reads the files of six repositories once each, without counts, and marks them', async () => {
    const reads: [string, RepoLevel][] = [];
    const git = projects({
      gitRepos: () => ok(repoList({ repos: SIX })),
      gitRepo: (id, level) => {
        reads.push([id, level]);
        return ok(repoDetail({ files: [change(`${id}.txt`, { added: null, removed: null })] }));
      },
    });
    const release = git.attach('p1', 'tree');
    await settle();
    expect(reads.map(([id]) => id).sort()).toEqual(['r0', 'r1', 'r2', 'r3', 'r4', 'r5']);
    expect(new Set(reads.map(([, level]) => level))).toEqual(new Set(['files']));
    expect(git.letter('p1', 'C:\\src\\atlas\\r0.txt')).toBe('M');
    expect(git.letter('p1', 'C:\\src\\atlas\\web\\r1.txt')).toBe('M');
    expect(git.folderMark('C:\\src\\atlas\\web')).toBe('changed');
    // What a watch says is read again, while the tree shows.
    git.heard('p1', { kind: 'changed', repo: 'r1', what: ['workTree'] });
    await settle();
    expect(reads.filter(([id]) => id === 'r1')).toHaveLength(2);
    release();
    git.heard('p1', { kind: 'changed', repo: 'r1', what: ['workTree'] });
    await settle();
    expect(reads.filter(([id]) => id === 'r1')).toHaveLength(2);
  });

  it('reads the counts as soon as the panel shows a checkout the tree read', async () => {
    const levels: RepoLevel[] = [];
    const git = projects({
      gitRepos: () => ok(repoList()),
      gitRepo: (_id, level) => {
        levels.push(level);
        return ok(repoDetail());
      },
    });
    const release = git.attach('p1', 'tree');
    await settle();
    const repo = git.shown('p1', 'panel');
    const look = repo?.look('panel');
    await settle();
    expect(levels).toEqual(['files', 'full']);
    look?.();
    release();
  });
});

describe("the repository of a tab's file (2.4, FE 2.9)", () => {
  const target = { scope: { kind: 'project' as const, id: 'p1' }, base: 'C:\\src\\atlas', path: 'src/a.rs' };

  it('finds a listed checkout, or makes one for a file outside every list', async () => {
    const git = projects({
      gitRepos: () => ok(repoList()),
      gitLocate: (_root, path) => ok({ kind: 'found', repo: path === 'x' ? 'other' : repoView().id, path }),
    });
    git.attach('p1');
    await settle();
    const listed = await git.locate(target);
    expect(listed.kind === 'found' && listed.repo).toBe(git.repo(repoView().id));
    const outside = await git.locate({ ...target, path: 'x' });
    expect(outside.kind === 'found' && outside.repo.id).toBe('other');
    expect(git.repo('other')).toBeDefined();
    expect(git.projectOf('other')).toBeNull();
  });

  it("tells the folder's state, a root that went, and a refusal", async () => {
    const git = projects({
      gitLocate: (_root, path) =>
        path === 'bad' ? refused('denied', 'no') : ok({ kind: 'state', folder: { state: 'none' } }),
    });
    expect(await git.locate(target)).toEqual({ kind: 'state', folder: { state: 'none' } });
    expect(await git.locate({ ...target, base: 'gone' })).toEqual({ kind: 'gone' });
    const failed = await git.locate({ ...target, path: 'bad' });
    expect(failed.kind === 'failed' && failed.error.code).toBe('denied');
  });

  it('keeps the diff a row asked for per tab, and goes back to the last commit', () => {
    const git = projects({});
    expect(git.diffSource('file:a')).toEqual({ kind: 'head', from: null });
    git.setDiffSource('file:a', { kind: 'staged', from: 'old.rs' });
    expect(git.diffSource('file:a')).toEqual({ kind: 'staged', from: 'old.rs' });
    git.setDiffSource('file:a', null);
    expect(git.diffSource('file:a').kind).toBe('head');
  });

  it('knows which files are in conflict', async () => {
    const git = projects({
      gitRepos: () => ok(repoList()),
      gitRepo: () => ok(repoDetail({ files: [change('src/a.rs', { group: 'conflict', letter: '!' })] })),
    });
    git.attach('p1');
    await settle();
    const repo = git.shown('p1', 'panel');
    await repo?.refresh();
    expect(git.conflictAt('C:\\src\\atlas\\src\\a.rs')).toBe(true);
    expect(git.conflictAt('C:\\src\\atlas\\src\\b.rs')).toBe(false);
  });
});
