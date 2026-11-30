// Every operation in a repository: started by the user's click or
// key, one call of `git_op`, its progress, its cancel, and its questions. A question is data: it waits in
// one queue, a dialog shows the first, and the user's answer sends the same operation again. Nothing here
// starts by itself, answers by itself or tries again.

import {
  gitApi,
  gitChannel,
  type AccessCheck,
  type GitApi,
  type GitFailure,
  type GitOp,
  type OpAnswer,
  type OpEvent,
  type OpNeed,
  type OpResult,
  type PromptKind,
  type PublishTo,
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
    } else if (event.kind === 'progress') {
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
  /** A failure that is said elsewhere is not the strip's. */
  dismissed(): void;
  /** The list it came from is out of date. */
  stale(): void;
}

/** A question that waits for the user. */
export interface Ask {
  readonly target: OpTarget;
  readonly op: GitOp;
  readonly need: OpNeed;
  /** What was answered last time and why the host would not take it (Publish). */
  readonly tried?: Tried | null;
}

/** A Publish the host refused: the dialog shows it again with what was chosen and why. */
export interface Tried {
  readonly to: PublishTo;
  readonly problem: string;
}

/** What a host refuses of a new repository, said in the Publish dialog itself. */
export const PUBLISH_PROBLEMS: readonly string[] = ['repoExists', 'cannotCreate'];

interface Waiting extends Ask {
  readonly resolve: (answer: OpAnswer | null) => void;
}

/**
 * A dialog's own answer to a question it has shown with all it names, or 'dismiss' when it shows the
 * question itself; null: the question is asked.
 */
export type Answered = (need: OpNeed) => OpAnswer | 'dismiss' | null;

/** What SSH asks for an operation, on screen until it is answered or its operation ends. */
export interface Prompt {
  readonly id: number;
  readonly prompt: PromptKind;
}

export interface OpsDeps {
  api: GitApi;
  channel: () => ReturnType<typeof gitChannel<OpEvent>>;
}

export class GitOps {
  #asks = $state.raw<readonly Waiting[]>([]);
  #prompts = $state.raw<readonly Prompt[]>([]);
  readonly #deps: OpsDeps;

  constructor(deps: Partial<OpsDeps> = {}) {
    this.#deps = { api: deps.api ?? gitApi, channel: deps.channel ?? gitChannel<OpEvent> };
  }

  /** The question on screen; the others wait behind it. */
  get ask(): Ask | null {
    return this.#asks[0] ?? null;
  }

  /** What SSH asks on screen; the others wait behind it. */
  get prompt(): Prompt | null {
    return this.#prompts[0] ?? null;
  }

  /** An event of a running operation: its progress, or what SSH asks for it. */
  #heard(progress: Progress, event: OpEvent): void {
    if (event.kind === 'prompt') this.#prompts = [...this.#prompts, { id: event.id, prompt: event.prompt }];
    else if (event.kind === 'promptEnded') this.#prompts = this.#prompts.filter((p) => p.id !== event.id);
    else progress.heard(event);
  }

  /** The user's answer to what SSH asks; null: Cancel. */
  async answerPrompt(id: number, answer: string | null): Promise<void> {
    this.#prompts = this.#prompts.filter((p) => p.id !== id);
    try {
      await this.#deps.api.gitPromptAnswer(id, answer);
    } catch {
      // The question went meanwhile: its operation says how it ended.
    }
  }

  /** Runs an operation; null when the user dismissed its question. */
  async run(target: OpTarget, op: GitOp, answered: Answered = () => null): Promise<OpResult | null> {
    let answer: OpAnswer | null = null;
    let tried: Tried | null = null;
    for (;;) {
      const result = await this.#once(target, op, answer);
      // A name the host has, or a sign-in that may not make one: the dialog asks again, with it.
      if (
        result?.kind === 'failed' &&
        answer?.kind === 'publish' &&
        PUBLISH_PROBLEMS.includes(result.failure.code)
      ) {
        target.dismissed();
        tried = { to: answer.to, problem: result.failure.code };
        answer = null;
        continue;
      }
      if (result === null || result.kind !== 'need') return result;
      const own = answered(result.need);
      if (own === 'dismiss') return null;
      answer = own ?? (await this.#asked(target, op, result.need, tried));
      if (answer === null) return null;
    }
  }

  async #once(target: OpTarget, op: GitOp, answer: OpAnswer | null): Promise<OpResult | null> {
    const run = new RunningOp(op);
    const channel = this.#deps.channel();
    channel.onmessage = (event) => this.#heard(run, event);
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

  #asked(target: OpTarget, op: GitOp, need: OpNeed, tried: Tried | null = null): Promise<OpAnswer | null> {
    return new Promise((resolve) => {
      this.#asks = [...this.#asks, { target, op, need, tried, resolve }];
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

  /**
   * Clones into a project's folder as a Git profile (null: the one the core gives a clone of the
   * address); its failure is the dialog's to say.
   */
  async clone(
    projectId: string,
    url: string,
    progress: Progress,
    profile: string | null = null,
  ): Promise<OpResult> {
    const channel = this.#deps.channel();
    channel.onmessage = (event) => this.#heard(progress, event);
    try {
      const r = await this.#deps.api.gitClone(projectId, url, profile, channel);
      return r.status === 'ok' ? r.data : { kind: 'failed', failure: failureOf(r.error), detail: null };
    } catch (e) {
      return { kind: 'failed', failure: failureOf(errorOf(e)), detail: null };
    }
  }

  /**
   * Check access of Add a remote: `git ls-remote` of an address as the repository's Git profile,
   * on the user's click; what SSH asks is asked as for an operation. Null: it was cancelled.
   */
  async checkAccess(repoId: string, address: string, progress: Progress): Promise<AccessCheck | null> {
    const channel = this.#deps.channel();
    channel.onmessage = (event) => this.#heard(progress, event);
    try {
      const r = await this.#deps.api.gitCheckAccess(repoId, address, channel);
      if (r.status === 'ok') return r.data;
      if (r.error.code === 'cancelled') return null;
      return { kind: 'failed', failure: failureOf(r.error) };
    } catch (e) {
      return { kind: 'failed', failure: failureOf(errorOf(e)) };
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
  remoteCreate: 'net',
  forcePush: 'net',
  branchPush: 'net',
  // It moves a branch that is not checked out: no file.
  branchPull: 'net',
  remoteBranchDelete: 'net',
  tagPush: 'net',
  remoteTagDelete: 'net',
  download: 'net',
  pull: 'both',
  submoduleUpdate: 'both',
  branchRename: 'refs',
  branchDelete: 'refs',
  branchForward: 'refs',
  branchUpstream: 'refs',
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
