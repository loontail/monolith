// Every operation in a repository (docs/design/redesign/git.md 5.1, 6.4): started by the user's click or
// key, one call of `git_op`, its progress, its cancel, and its questions. A question is data: it waits in
// one queue, a dialog shows the first, and the user's answer sends the same operation again. Nothing here
// starts by itself, answers by itself or tries again.

import {
  gitApi,
  gitChannel,
  type GitApi,
  type GitFailure,
  type GitOp,
  type OpAnswer,
  type OpEvent,
  type OpNeed,
  type OpResult,
} from './api';
import { errorOf, failureOf, isStale } from './errors';

/** After this long the strip says what runs, ms. */
export const SLOW_MS = 1000;

/** How far something is that runs in the core. */
export class Progress {
  /** Its number in the core, once it started there. */
  id = $state<number | null>(null);
  cancellable = $state(false);
  /** The user stopped it; it ends as soon as git does. */
  cancelled = $state(false);
  phase = $state<string | null>(null);
  percent = $state<number | null>(null);
  line = $state<string | null>(null);

  heard(event: OpEvent): void {
    if (event.kind === 'started') {
      this.id = event.id;
      this.cancellable = event.cancellable;
    } else {
      this.phase = event.phase ?? null;
      this.percent = event.percent ?? null;
      this.line = event.line ?? null;
    }
  }
}

/** An operation that runs. */
export class RunningOp extends Progress {
  readonly op: GitOp;
  /** It runs longer than a second. */
  slow = $state(false);

  constructor(op: GitOp) {
    super();
    this.op = op;
  }
}

/** What an operation needs of its checkout (`RepoState`). */
export interface OpTarget {
  readonly id: string;
  begun(run: RunningOp): void;
  ended(run: RunningOp, result: OpResult): void;
  failed(failure: GitFailure, op: GitOp): void;
  /** The list it came from is out of date. */
  stale(): void;
}

/** A question that waits for the user. */
export interface Ask {
  readonly target: OpTarget;
  readonly op: GitOp;
  readonly need: OpNeed;
}

interface Waiting extends Ask {
  readonly resolve: (answer: OpAnswer | null) => void;
}

/**
 * A dialog's own answer to a question it has shown with all it names, or 'dismiss' when it shows the
 * question itself; null: the question is asked.
 */
export type Answered = (need: OpNeed) => OpAnswer | 'dismiss' | null;

export interface OpsDeps {
  api: GitApi;
  channel: () => ReturnType<typeof gitChannel<OpEvent>>;
}

export class GitOps {
  #asks = $state.raw<readonly Waiting[]>([]);
  readonly #deps: OpsDeps;

  constructor(deps: Partial<OpsDeps> = {}) {
    this.#deps = { api: deps.api ?? gitApi, channel: deps.channel ?? gitChannel<OpEvent> };
  }

  /** The question on screen; the others wait behind it. */
  get ask(): Ask | null {
    return this.#asks[0] ?? null;
  }

  /** Runs an operation; null when the user dismissed its question. */
  async run(target: OpTarget, op: GitOp, answered: Answered = () => null): Promise<OpResult | null> {
    let answer: OpAnswer | null = null;
    for (;;) {
      const result = await this.#once(target, op, answer);
      if (result === null || result.kind !== 'need') return result;
      const own = answered(result.need);
      if (own === 'dismiss') return null;
      answer = own ?? (await this.#asked(target, op, result.need));
      if (answer === null) return null;
    }
  }

  async #once(target: OpTarget, op: GitOp, answer: OpAnswer | null): Promise<OpResult | null> {
    const run = new RunningOp(op);
    const channel = this.#deps.channel();
    channel.onmessage = (event) => run.heard(event);
    const timer = setTimeout(() => (run.slow = true), SLOW_MS);
    target.begun(run);
    let result: OpResult;
    try {
      const r = await this.#deps.api.gitOp(target.id, op, answer, channel);
      if (r.status === 'ok') result = r.data;
      else {
        if (isStale(r.error)) target.stale();
        result = { kind: 'failed', failure: failureOf(r.error), detail: null };
      }
    } catch (e) {
      result = { kind: 'failed', failure: failureOf(errorOf(e)), detail: null };
    } finally {
      clearTimeout(timer);
    }
    target.ended(run, result);
    if (result.kind === 'failed') target.failed(result.failure, op);
    return result;
  }

  #asked(target: OpTarget, op: GitOp, need: OpNeed): Promise<OpAnswer | null> {
    return new Promise((resolve) => {
      this.#asks = [...this.#asks, { target, op, need, resolve }];
    });
  }

  /** The user's answer to the question on screen. */
  answer(value: OpAnswer): void {
    this.#next(value);
  }

  /** The user does not want it. */
  dismiss(): void {
    this.#next(null);
  }

  #next(value: OpAnswer | null): void {
    const [first, ...rest] = this.#asks;
    this.#asks = rest;
    first?.resolve(value);
  }

  /** Clones into a project's folder; its failure is the dialog's to say. */
  async clone(projectId: string, url: string, progress: Progress): Promise<OpResult> {
    const channel = this.#deps.channel();
    channel.onmessage = (event) => progress.heard(event);
    try {
      const r = await this.#deps.api.gitClone(projectId, url, null, channel);
      return r.status === 'ok' ? r.data : { kind: 'failed', failure: failureOf(r.error), detail: null };
    } catch (e) {
      return { kind: 'failed', failure: failureOf(errorOf(e)), detail: null };
    }
  }

  /** Stops what runs. */
  async cancel(run: Progress): Promise<void> {
    if (run.id === null || run.cancelled) return;
    run.cancelled = true;
    try {
      await this.#deps.api.gitOpCancel(run.id);
    } catch {
      // It ended meanwhile, or the core is gone: its own answer says so.
    }
  }

  /** What an operation printed; null when it is not kept any more. */
  async output(op: number): Promise<string | null> {
    try {
      const r = await this.#deps.api.gitOutput(op);
      return r.status === 'ok' ? r.data : null;
    } catch {
      return null;
    }
  }
}

/** What an operation holds while it runs (the core's classes as the controls need them). */
export type OpClass = 'index' | 'net' | 'both' | 'refs';

const CLASSES: Readonly<Partial<Record<GitOp['op'], OpClass>>> = {
  fetch: 'net',
  prune: 'net',
  push: 'net',
  publish: 'net',
  forcePush: 'net',
  remoteBranchDelete: 'net',
  tagPush: 'net',
  remoteTagDelete: 'net',
  download: 'net',
  pull: 'both',
  submoduleUpdate: 'both',
  branchRename: 'refs',
  branchDelete: 'refs',
  branchForward: 'refs',
  tagCreate: 'refs',
  tagDelete: 'refs',
  remoteAdd: 'refs',
  remoteAddress: 'refs',
  remoteRename: 'refs',
  remoteRemove: 'refs',
  stashDrop: 'refs',
  stashRename: 'refs',
  worktreeLock: 'refs',
  worktreeUnlock: 'refs',
  worktreeRemove: 'refs',
  worktreeForget: 'refs',
  allowLongPaths: 'refs',
};

export function classOf(op: GitOp): OpClass {
  if (op.op === 'switch') return op.to.kind === 'pr' ? 'both' : 'index';
  return CLASSES[op.op] ?? 'index';
}
