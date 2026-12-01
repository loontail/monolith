// The blames that are kept: one read for each state of a file, its parts as git tells them, the
// file's older states and the reads nobody looked at forgotten, and the read ahead once idle.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { gitBindings, useGitApi, type BlameCommit, type BlamePart, type GitApi } from './api';
import { AHEAD_MS, blameState, Blames, KEPT } from './blames.svelte';
import { change, fakeGitApi, ok, refused, repoDetail } from './fake';
import type { RepoState } from './repo.svelte';

const commit = (id: string): BlameCommit => ({
  id: id.repeat(40),
  author: { name: 'Sam', email: 'sam@example.invalid' },
  time: 1,
  summary: id,
  uncommitted: false,
});

/** Git's blame, whose parts and answer the test gives. */
function gitWithParts(): { asked: string[]; tell: (part: BlamePart) => void; answer: () => void } {
  const asked: string[] = [];
  let tells: ((part: BlamePart) => void)[] = [];
  let answers: (() => void)[] = [];
  const blame: GitApi['gitBlame'] = async (_repo, path, _rev, onPart) => {
    asked.push(path);
    tells.push((part) => onPart.onmessage(part));
    await new Promise<void>((resolve) => answers.push(resolve));
    return ok({ commits: [commit('a'), commit('b')], lines: [1, 0, 0], truncated: false });
  };
  useGitApi(fakeGitApi({ gitBlame: blame }));
  return {
    asked,
    tell: (part) => tells.forEach((t) => t(part)),
    answer: () => {
      for (const a of answers) a();
      [tells, answers] = [[], []];
    },
  };
}

/** A checkout as Blame reads it. */
const checkout = (over: Partial<RepoState> = {}): RepoState =>
  ({ id: 'r1', detail: repoDetail(), version: 1, error: null, ...over }) as RepoState;

afterEach(() => {
  useGitApi(gitBindings);
  vi.useRealTimers();
});

describe('a file’s blame', () => {
  it('is read once for a state, its parts kept as they come, and the answer at the end', async () => {
    const git = gitWithParts();
    const blames = new Blames();
    const read = blames.read('r1', 'a.rs', 's1');
    expect(blames.read('r1', 'a.rs', 's1')).toBe(read);
    expect(git.asked).toEqual(['a.rs']);
    // The newest change first: the lines it has, the others not yet told.
    git.tell({ commits: [commit('a')], runs: [{ line: 1, count: 2, commit: 0 }] });
    expect([read.told, read.commits.map((c) => c.summary), [...read.lines]]).toEqual([
      1,
      ['a'],
      [undefined, 0, 0],
    ]);
    git.tell({ commits: [commit('b')], runs: [{ line: 0, count: 1, commit: 1 }] });
    expect([...read.lines]).toEqual([1, 0, 0]);
    git.answer();
    await read.done;
    expect(read.over && read.answer?.lines).toEqual([1, 0, 0]);
    expect(blames.peek('r1', 'a.rs', 's1')).toBe(read);
  });

  it('of another state is another read, and the older one goes', async () => {
    const git = gitWithParts();
    const blames = new Blames();
    const first = blames.read('r1', 'a.rs', 's1');
    const next = blames.read('r1', 'a.rs', 's2');
    expect(next).not.toBe(first);
    expect(blames.peek('r1', 'a.rs', 's1')).toBeNull();
    expect(git.asked).toEqual(['a.rs', 'a.rs']);
    git.answer();
    await Promise.all([first.done, next.done]);
  });

  it('that nobody looked at is forgotten, and read again by the next look', async () => {
    let answer = refused('cancelled');
    useGitApi(fakeGitApi({ gitBlame: () => answer }));
    const blames = new Blames();
    const read = blames.read('r1', 'a.rs', 's1');
    await read.done;
    expect(read.error?.code).toBe('cancelled');
    expect(blames.peek('r1', 'a.rs', 's1')).toBeNull();
    // One that git refused stays: asked again, it says the same.
    answer = refused('notTracked');
    const again = blames.read('r1', 'a.rs', 's1');
    expect(again).not.toBe(read);
    await again.done;
    expect(blames.read('r1', 'a.rs', 's1')).toBe(again);
    expect(blames.again('r1', 'a.rs', 's1')).not.toBe(again);
  });

  it('is kept for so many files, the oldest one going first', async () => {
    useGitApi(fakeGitApi({ gitBlame: () => ok({ commits: [], lines: [], truncated: false }) }));
    const blames = new Blames();
    const first = blames.read('r1', 'f0', 's');
    for (let i = 1; i <= KEPT; i++) blames.read('r1', `f${i}`, 's');
    expect(blames.peek('r1', 'f0', 's')).toBeNull();
    expect(blames.peek('r1', 'f1', 's')).not.toBeNull();
    await first.done;
  });

  it('is read ahead once the page is idle, for the state the file still has then', async () => {
    vi.useFakeTimers();
    const asked: string[] = [];
    useGitApi(
      fakeGitApi({
        gitBlame: async (_repo, path) => {
          asked.push(path);
          return ok({ commits: [], lines: [], truncated: false });
        },
      }),
    );
    const blames = new Blames();
    const repo = checkout();
    const state = blameState(repo, 'a.rs') as string;
    blames.ahead(repo, 'a.rs', state);
    expect(asked).toEqual([]);
    await vi.advanceTimersByTimeAsync(AHEAD_MS);
    expect(asked).toEqual(['a.rs']);
    // Stopped before the page was idle: nothing is read.
    blames.ahead(repo, 'b.rs', state)();
    await vi.advanceTimersByTimeAsync(AHEAD_MS);
    // A state that changed meanwhile is read by the wait for the new one.
    const moving = checkout({ version: 1, detail: repoDetail({ files: [change('c.rs')] }) });
    const before = blameState(moving, 'c.rs') as string;
    blames.ahead(moving, 'c.rs', before);
    (moving as { version: number }).version = 2;
    await vi.advanceTimersByTimeAsync(AHEAD_MS);
    expect(asked).toEqual(['a.rs']);
    // What is read already is not read again.
    blames.ahead(repo, 'a.rs', state);
    await vi.advanceTimersByTimeAsync(AHEAD_MS);
    expect(asked).toEqual(['a.rs']);
  });
});

describe('the state of a file', () => {
  it('is HEAD and its entries, and while it differs from HEAD every read of the checkout', () => {
    const clean = checkout();
    expect(blameState(clean, 'a.rs')).toBe(blameState(checkout({ version: 7 }), 'a.rs'));
    const changed = checkout({ detail: repoDetail({ files: [change('a.rs')] }) });
    expect(blameState(changed, 'a.rs')).not.toBe(blameState({ ...changed, version: 2 } as RepoState, 'a.rs'));
    expect(blameState(changed, 'a.rs')).not.toBe(blameState(clean, 'a.rs'));
    // Until the checkout is read: none; where that failed, each read is another.
    expect(blameState(checkout({ detail: null }), 'a.rs')).toBeNull();
    const failed = checkout({ detail: null, error: { kind: 'unavailable', code: 'failed', message: 'x' } });
    expect(blameState(failed, 'a.rs')).not.toBeNull();
  });
});
