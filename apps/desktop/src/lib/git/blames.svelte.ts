// Who wrote a file's lines, as git tells it: one read for each state of the file in its checkout,
// kept for every view that asks again. Blame shows at once what was read before (a file's tab and
// the Git tab's file read it ahead while the page is idle) and otherwise fills in as git tells it,
// the newest changes first. The state is HEAD and the file's entries in the checkout's state, and
// while the saved file differs from HEAD every read of that state (a write may keep its counts): a
// commit, a checkout or a save is another state, and the reads of the file's older states go. A read
// nobody looks at any more ends in the core (`cancelled`) and is forgotten: the next look reads again.

import { gitApi, gitChannel, type BlameCommit, type BlamePart, type BlameView, type GitError } from './api';
import { errorOf } from './errors';
import type { RepoState } from './repo.svelte';

/** Files whose reads are kept. */
export const KEPT = 32;
/** A state the file keeps this long is read ahead, ms: a run of saves is read once. */
export const AHEAD_MS = 500;
/** How long the read ahead waits for the page to be idle at most, ms. */
const IDLE_MS = 2_000;

/**
 * What makes a file's blame another: null while the checkout's state is read for the first time.
 * Where that read failed, each read of the state is another.
 */
export function blameState(repo: RepoState, path: string): string | null {
  const detail = repo.detail;
  if (!detail) return repo.error ? `?${repo.version}` : null;
  const entries = detail.files.filter((e) => e.path === path);
  const changes = entries.map((e) => `${e.group}${e.letter}${e.added}:${e.removed}`).join();
  const written = entries.length > 0 ? repo.version : '';
  return `${detail.brief.head.oid ?? ''}|${changes}|${written}`;
}

/** One read of a file's blame, as git tells it. */
export class BlameRead {
  readonly repo: string;
  readonly path: string;
  readonly state: string;
  /** Counts what came (a part, the answer, a failure): what shows of it is drawn again. */
  told = $state(0);
  /** Git's whole answer, once it is there. */
  answer = $state.raw<BlameView | null>(null);
  error = $state.raw<GitError | null>(null);
  /** The commits told so far, in the blame's order. Read with `told`. */
  readonly commits: BlameCommit[] = [];
  /** The place in `commits` of each line told so far, by the line (0-based). Read with `told`. */
  readonly lines: number[] = [];
  readonly done: Promise<void>;

  constructor(repo: string, path: string, state: string, start: (read: BlameRead) => Promise<void>) {
    this.repo = repo;
    this.path = path;
    this.state = state;
    this.done = start(this);
  }

  /** The read is over: an answer or a failure. */
  get over(): boolean {
    return this.answer !== null || this.error !== null;
  }

  /** What git told meanwhile. */
  take(part: BlamePart): void {
    this.commits.push(...part.commits);
    for (const run of part.runs)
      for (let at = run.line; at < run.line + run.count; at++) this.lines[at] = run.commit;
    this.told++;
  }
}

/** Runs `then` once the page is idle, after `delay`; the function returned stops the wait. */
export function whenIdle(then: () => void, delay = 0): () => void {
  let idle: number | null = null;
  const timer = setTimeout(() => {
    if (typeof requestIdleCallback === 'function') idle = requestIdleCallback(then, { timeout: IDLE_MS });
    else then();
  }, delay);
  return () => {
    clearTimeout(timer);
    if (idle !== null) cancelIdleCallback(idle);
  };
}

export class Blames {
  /** The latest read of each file, by its repository and path, the oldest first. */
  // Bookkeeping, never rendered: what renders is a read's own state.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #reads = new Map<string, BlameRead>();

  /** The read of a file at a state: the one there is, else one that starts now. */
  read(repo: string, path: string, state: string): BlameRead {
    const key = `${repo}\u0000${path}`;
    const known = this.#reads.get(key);
    if (known && known.state === state) {
      // The newest stays last.
      this.#reads.delete(key);
      this.#reads.set(key, known);
      return known;
    }
    const read = new BlameRead(repo, path, state, (r) => this.#run(key, r));
    this.#reads.delete(key);
    this.#reads.set(key, read);
    for (const old of this.#reads.keys()) {
      if (this.#reads.size <= KEPT) break;
      this.#reads.delete(old);
    }
    return read;
  }

  /** The read of a file at a state, where there is one. */
  peek(repo: string, path: string, state: string): BlameRead | null {
    const known = this.#reads.get(`${repo}\u0000${path}`);
    return known && known.state === state ? known : null;
  }

  /** Forgets every read (between tests: a page has one world, whose reads it keeps). */
  forget(): void {
    this.#reads.clear();
  }

  /** Reads the file at that state again (Try again, a file that changed under git's read). */
  again(repo: string, path: string, state: string): BlameRead {
    this.#reads.delete(`${repo}\u0000${path}`);
    return this.read(repo, path, state);
  }

  /**
   * Reads a file's blame ahead, once the page is idle, for the state it has then; the function
   * returned stops the wait. A read that started goes on while a view looks at the checkout.
   */
  ahead(repo: RepoState, path: string, state: string): () => void {
    if (this.peek(repo.id, path, state)) return () => {};
    return whenIdle(() => {
      if (blameState(repo, path) === state) this.read(repo.id, path, state);
    }, AHEAD_MS);
  }

  async #run(key: string, read: BlameRead): Promise<void> {
    const channel = gitChannel<BlamePart>();
    channel.onmessage = (part) => {
      if (!read.over) read.take(part);
    };
    try {
      const r = await gitApi.gitBlame(read.repo, read.path, null, channel);
      if (r.status === 'ok') read.answer = r.data;
      else read.error = r.error;
    } catch (e) {
      read.error = errorOf(e);
    }
    read.told++;
    // Nobody looked: the next look reads again.
    if (read.error?.code === 'cancelled' && this.#reads.get(key) === read) this.#reads.delete(key);
  }
}

export const blames = new Blames();
