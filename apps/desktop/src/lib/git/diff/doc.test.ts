// How a view keeps a file's diff: the whole file while it is small,
// three lines of context when it is not, nothing changes while the same lines changed, picked lines stay
// where they still are, and lines a view acts on carry the rev they were read with.

import { beforeEach, describe, expect, it } from 'vitest';
import type { DiffLine, DiffSource, FileDiff, GitApi, GitResult, OpResult } from '../api';
import { liveSource } from '../changes';
import { change, fakeGitApi, fileDiff, ok, refused, repoDetail, repoView } from '../fake';
import { GitOps } from '../ops.svelte';
import { RepoState } from '../repo.svelte';
import { GitStorage } from '../storage';
import { DiffDoc, forgetDiffs, KEPT_DIFFS, WHOLE } from './doc.svelte';

beforeEach(forgetDiffs);

const line = (kind: DiffLine['kind'], old: number | null, now: number | null, text = ''): DiffLine => ({
  kind,
  old,
  new: now,
  text,
  noNewline: false,
});

const memory = () => new GitStorage({ getItem: () => null, setItem: () => {} });

const TWO = [
  line('context', 1, 1, 'a'),
  line('del', 2, null, 'b'),
  line('add', null, 2, 'B'),
  line('context', 3, 3, 'c'),
  line('del', 4, null, 'd'),
  line('add', null, 4, 'D'),
  line('context', 5, 5, 'e'),
];
const ONE = [
  line('context', 1, 1, 'a'),
  line('context', 2, 2, 'B'),
  line('context', 3, 3, 'c'),
  ...TWO.slice(4),
];

const text = (lines: DiffLine[], rev: string, over: Partial<FileDiff> = {}) =>
  fileDiff({
    path: 'a.rs',
    what: 'text',
    rev,
    hunks: [{ oldStart: 1, newStart: 1, section: '', lines }],
    ...over,
  });

const SOURCE: DiffSource = { kind: 'unstaged', path: 'a.rs', from: null };

function setup(api: Partial<GitApi>, source: DiffSource = SOURCE) {
  const full = fakeGitApi(api);
  const repo = new RepoState(repoView(), { api: full, ops: new GitOps({ api: full }), storage: memory() });
  const doc = new DiffDoc({ api: full, repo: () => repo, source: () => source, visible: () => true });
  return { repo, doc };
}

describe('reading a diff (2.4)', () => {
  it('asks for the whole file, and for three lines when the whole is cut', async () => {
    const asked: (number | null)[] = [];
    const { doc } = setup({
      gitDiff: (_r, _s, context) => {
        asked.push(context);
        return ok(text(TWO, 'r1', { truncated: context === WHOLE }));
      },
    });
    await doc.read();
    expect(asked).toEqual([WHOLE, null]);
    expect(doc.whole).toBe(false);
    // The source is too large: it is not asked for whole again.
    await doc.read();
    expect(asked).toEqual([WHOLE, null, null]);
  });

  it('keeps everything while the same lines changed, and carries the picks when they did not', async () => {
    let answer = text(TWO, 'r1');
    const { doc } = setup({ gitDiff: () => ok(answer) });
    await doc.read();
    expect(doc.whole).toBe(true);
    expect(doc.current).toBe(0);
    doc.pick(4);
    doc.toggle(5);
    const before = doc.diff;
    await doc.read();
    expect(doc.diff).toBe(before);
    // The first run was staged: the second is the first now, its lines two places up.
    answer = text(ONE, 'r2');
    doc.current = 1;
    await doc.read();
    expect([...doc.picked].sort()).toEqual([3, 4]);
    expect(doc.current).toBe(0);
  });

  it('shows a diff read lately at once in a view that comes back, and reads it again', async () => {
    let answer = text(TWO, 'r1');
    let reads = 0;
    const api = {
      gitDiff: () => {
        reads++;
        return ok(answer);
      },
    };
    const { doc } = setup(api);
    await doc.read();
    // The view went and comes back: a new view of the same file.
    const { doc: again } = setup(api);
    answer = text(ONE, 'r2');
    const reading = again.read();
    expect([again.diff?.rev, again.whole, again.current]).toEqual(['r1', true, 0]);
    await reading;
    expect([again.diff?.rev, reads]).toEqual(['r2', 2]);
    // Another file waits for its own.
    const { doc: other } = setup(api, { ...SOURCE, path: 'b.rs' });
    void other.read();
    expect(other.diff).toBeNull();
    for (let i = 0; i < KEPT_DIFFS; i++) await setup(api, { ...SOURCE, path: `f${i}.rs` }).doc.read();
    const { doc: late } = setup(api);
    void late.read();
    expect(late.diff).toBeNull();
  });

  it('waits with nothing to show only while it is read, and LoadingState waits its own moment', async () => {
    let answer: (diff: GitResult<FileDiff>) => void = () => {};
    const { doc } = setup({ gitDiff: () => new Promise((done) => (answer = done)) });
    const reading = doc.read();
    expect(doc.waiting).toBe(true);
    answer(await ok(text(TWO, 'r1')));
    await reading;
    expect(doc.waiting).toBe(false);
    // Read again with the diff on screen: nothing to wait for.
    const again = doc.read();
    expect(doc.waiting).toBe(false);
    answer(await ok(text(TWO, 'r2')));
    await again;
  });

  it('says what failed and keeps what it showed', async () => {
    let fail = false;
    const { doc } = setup({
      gitDiff: () => (fail ? refused('gitFailed', 'bad object') : ok(text(TWO, 'r1'))),
    });
    await doc.read();
    fail = true;
    await doc.read();
    expect(doc.diff?.rev).toBe('r1');
    const { doc: other } = setup({ gitDiff: () => refused('gitFailed', 'bad object') });
    await other.read();
    expect(other.error?.message).toBe('bad object');
  });
});

describe('acting on lines (6.8)', () => {
  it('sends the picked lines by their side with the rev that was read', async () => {
    const sent: unknown[] = [];
    const { doc } = setup({
      gitDiff: () => ok(text(TWO, 'r1')),
      gitOp: (_r, op) => {
        sent.push(op);
        return ok<OpResult>({ kind: 'done', detail: repoDetail(), refsMoved: false, note: null });
      },
    });
    await doc.read();
    doc.pick(1);
    doc.pick(2, true);
    await doc.act('stage');
    expect(sent).toEqual([{ op: 'stageLines', source: SOURCE, rev: 'r1', picks: { old: [2], new: [2] } }]);
    // Without picks: the current run.
    doc.current = 1;
    await doc.act('discard');
    expect(sent[1]).toMatchObject({ op: 'discardLines', picks: { old: [4], new: [4] } });
  });

  it('reads again when the diff changed meanwhile, and keeps the picks', async () => {
    let reads = 0;
    const { doc, repo } = setup({
      gitDiff: () => {
        reads++;
        return ok(text(TWO, reads === 1 ? 'r1' : 'r2'));
      },
      gitOp: () => refused('stale', 'the diff changed meanwhile'),
    });
    await doc.read();
    doc.pick(2);
    const result = await doc.act('stage');
    expect(result?.kind === 'failed' && result.failure.code).toBe('stale');
    expect(reads).toBe(2);
    expect(doc.diff?.rev).toBe('r2');
    expect([...doc.picked]).toEqual([2]);
    expect(repo.failure?.failure.code).toBe('stale');
  });

  it('knows what the lines of each side can do', async () => {
    const answer = ok(text(TWO, 'r1'));
    const of = async (source: DiffSource, staged = false) => {
      const { doc, repo } = setup({ gitDiff: () => answer }, source);
      if (staged) repo.take(repoDetail({ files: [change('a.rs', { group: 'staged' })] }));
      await doc.read();
      return doc.actions();
    };
    expect(await of(SOURCE)).toBe('work');
    expect(await of({ kind: 'untracked', path: 'a.rs' })).toBe('work');
    expect(await of({ kind: 'staged', path: 'a.rs', from: null })).toBe('staged');
    expect(await of({ kind: 'work', path: 'a.rs', from: null })).toBe('work');
    expect(await of({ kind: 'work', path: 'a.rs', from: null }, true)).toBe('showUnstaged');
    expect(await of({ kind: 'commit', id: 'a'.repeat(40), path: 'a.rs', from: null })).toBe('none');
  });

  it('reads a file by its state now: a new file staged since is the rest, one git does not track is all added', async () => {
    const asked: DiffSource[] = [];
    const sent: unknown[] = [];
    const api: Partial<GitApi> = {
      gitDiff: (_r, s) => {
        asked.push(s);
        return ok(text(TWO, 'r1'));
      },
      gitOp: (_r, op) => {
        sent.push(op);
        return ok<OpResult>({ kind: 'done', detail: repoDetail(), refsMoved: false, note: null });
      },
    };
    const untracked: DiffSource = { kind: 'untracked', path: 'a.rs' };
    const { doc, repo } = setup(api, untracked);
    // Nothing is known of the checkout yet: as asked.
    expect(doc.source).toEqual(untracked);
    repo.take(repoDetail({ files: [change('a.rs', { untracked: true, letter: 'A' })] }));
    await doc.read();
    expect(asked.at(-1)).toEqual(untracked);
    expect(doc.actions()).toBe('work');
    // Staged and committed meanwhile: it is not shown all added, and no line of it is staged as new.
    repo.take(repoDetail({ files: [change('a.rs', { group: 'staged', letter: 'A' })] }));
    expect(doc.source).toEqual({ kind: 'unstaged', path: 'a.rs', from: null });
    // Read again, the same diff is the same: nothing that follows it starts over.
    const shown = doc.source;
    repo.take(repoDetail({ files: [change('a.rs', { group: 'staged', letter: 'A' })] }));
    expect(doc.source).toBe(shown);
    await doc.read();
    expect(asked.at(-1)).toEqual({ kind: 'unstaged', path: 'a.rs', from: null });

    // The work tree against HEAD of a file git does not track: its lines are staged as a new file's.
    const work: DiffSource = { kind: 'work', path: 'b.rs', from: null };
    const head = setup(api, work);
    head.repo.take(repoDetail({ files: [change('b.rs', { untracked: true, letter: 'A' })] }));
    expect(head.doc.source).toEqual({ kind: 'untracked', path: 'b.rs' });
    await head.doc.read();
    head.doc.pick(2);
    await head.doc.act('stage');
    expect(sent.at(-1)).toMatchObject({ op: 'stageLines', source: { kind: 'untracked', path: 'b.rs' } });
    // In an untracked folder too; with a staged side it stays the work tree against HEAD.
    const folder = [change('b/', { untracked: true, letter: 'A', folder: true })];
    expect(liveSource({ kind: 'work', path: 'b/c.rs', from: null }, folder)).toEqual({
      kind: 'untracked',
      path: 'b/c.rs',
    });
    const both = [change('b.rs', { untracked: true }), change('b.rs', { group: 'staged', letter: 'D' })];
    expect(liveSource(work, both)).toBe(work);
  });

  it('picks ranges, single lines and the current run, never an unchanged line', async () => {
    const { doc } = setup({ gitDiff: () => ok(text(TWO, 'r1')) });
    await doc.read();
    doc.pick(0);
    expect([...doc.picked]).toEqual([]);
    doc.pick(6, true);
    expect([...doc.picked].sort()).toEqual([1, 2, 4, 5]);
    doc.toggle(3);
    expect(doc.picked.has(3)).toBe(false);
    doc.current = 1;
    doc.pickBlock();
    expect([...doc.picked].sort()).toEqual([4, 5]);
    expect(doc.clear()).toBe(true);
    expect(doc.clear()).toBe(false);
  });
});
