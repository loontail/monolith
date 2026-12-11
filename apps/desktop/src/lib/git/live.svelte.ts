// What runs, failed or went well, at the place it was started from (`live.ts`): the pills and the
// graph's nodes ask what to show, and say while they show it, so that the Git tab's card says only
// what nothing on screen shows. The operations' own state (`RunningOp`, the repository's failure) is
// all there is: nothing here runs, waits or moves by itself but the moment a success is shown.

import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import type { GitFailure, GitOp, LocalRef, OpResult } from './api';
import {
  behindMore,
  onClouds,
  onRefs,
  overall,
  spotsOf,
  type HeadOf,
  type LiveHow,
  type Spot,
  type Spots,
} from './live';
import type { RunningOp } from './ops.svelte';

/** How long a success shows where it happened (the ring, what a fetch brought), ms. */
export const LIVE_DONE_MS = 2400;

/** What the live state reads of its checkout. */
export interface LiveFacts {
  readonly running: readonly RunningOp[];
  readonly failure: { readonly failure: GitFailure; readonly op: GitOp } | null;
  readonly head: HeadOf;
  readonly locals: readonly LocalRef[];
}

/** What a place shows. */
export type Live =
  | {
      readonly state: 'running';
      readonly run: RunningOp;
      readonly how: LiveHow;
      /** How far the whole operation is, percent; null where git says no figure. */
      readonly percent: number | null;
    }
  | { readonly state: 'failed'; readonly op: GitOp; readonly failure: GitFailure }
  | {
      readonly state: 'done';
      readonly op: GitOp;
      /** A fetch brought this many commits for the branch. */
      readonly news: number | null;
    };

interface Ended {
  readonly op: GitOp;
  readonly spots: readonly Spot[];
  /** The local branches before it, where it read a remote. */
  readonly before: readonly LocalRef[] | null;
}

/** Operations that only read a remote: they show on the branches they brought commits for. */
const READS: readonly GitOp['op'][] = ['fetch', 'prune'];
/** What only stages shows at once in its list: no place of its own. */
const QUIET: readonly GitOp['op'][] = [
  'stage',
  'stageAll',
  'stageLines',
  'unstage',
  'unstageAll',
  'unstageLines',
];

export class RepoLive {
  readonly #facts: () => LiveFacts;
  #ended = $state.raw<Ended | null>(null);
  #timer: ReturnType<typeof setTimeout> | null = null;
  /** The failure whose popup was put away: its place keeps its rim until it is closed. */
  folded = $state.raw<GitFailure | null>(null);
  /** What shows each operation now, in the order they came: the first holds its popup. */
  readonly #shown = new SvelteMap<GitOp, readonly object[]>();
  // Bookkeeping, never rendered.
  readonly #spots = new WeakMap<GitOp, Spots>();
  readonly #before = new WeakMap<RunningOp, readonly LocalRef[]>();
  readonly #most = new WeakMap<RunningOp, number>();

  constructor(facts: () => LiveFacts) {
    this.#facts = facts;
  }

  /** Its places are those of the state it began in (HEAD's branch before a switch). */
  begun(run: RunningOp): void {
    const facts = this.#facts();
    this.#spots.set(run.op, spotsOf(run.op, facts.head));
    if (READS.includes(run.op.op)) this.#before.set(run, facts.locals);
    this.#over(null);
    this.folded = null;
  }

  ended(run: RunningOp, result: OpResult): void {
    if (result.kind !== 'done' || QUIET.includes(run.op.op)) return;
    const spots = this.spotsOf(run.op).done;
    if (spots.length === 0) return;
    this.#over({ op: run.op, spots, before: this.#before.get(run) ?? null });
  }

  #over(ended: Ended | null): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = ended === null ? null : setTimeout(() => this.#over(null), LIVE_DONE_MS);
    this.#ended = ended;
  }

  spotsOf(op: GitOp): Spots {
    return this.#spots.get(op) ?? spotsOf(op, this.#facts().head);
  }

  /** How far a run is as one figure that only grows. */
  percentOf(run: RunningOp): number | null {
    const now = overall(run.op, run.phase, run.percent);
    if (now === null) return this.#most.get(run) ?? null;
    const most = Math.max(now, this.#most.get(run) ?? 0);
    this.#most.set(run, most);
    return most;
  }

  /** What a place shows, by whether a spot is its own. */
  #of(
    mine: (spots: readonly Spot[]) => boolean,
    news: (ended: Ended) => number | null = () => null,
  ): Live | null {
    const { running, failure } = this.#facts();
    for (const run of running) {
      if (QUIET.includes(run.op.op)) continue;
      const spots = this.spotsOf(run.op);
      if (!mine(spots.at)) continue;
      // What reads every remote shows on many pills at once: only their clouds turn.
      const many = spots.at.some((spot) => spot.kind === 'clouds');
      return { state: 'running', run, how: spots.how, percent: many ? null : this.percentOf(run) };
    }
    // What read every remote failed at the tool that started it (the graph's head), not at its clouds.
    const failedAt = failure ? this.spotsOf(failure.op).at : [];
    if (failure && !failedAt.some((spot) => spot.kind === 'clouds') && mine(failedAt))
      return { state: 'failed', op: failure.op, failure: failure.failure };
    const ended = this.#ended;
    if (!ended) return null;
    // What reads a remote shows on the branches it brought commits for, alone.
    if (ended.before !== null) {
      const brought = news(ended);
      return brought === null ? null : { state: 'done', op: ended.op, news: brought };
    }
    return mine(ended.spots) ? { state: 'done', op: ended.op, news: null } : null;
  }

  /** A pill: its names (a local branch and its remote's are one pill), its branch, its remotes. */
  pill(fulls: readonly string[], branch: string | null, remotes: readonly string[]): Live | null {
    return this.#of(
      (spots) => onRefs(spots, fulls) || onClouds(spots, remotes),
      (ended) => {
        if (ended.before === null) return null;
        if (branch === null) return null;
        return behindMore(ended.before, this.#facts().locals).get(branch) ?? null;
      },
    );
  }

  /** A node of the graph: a commit's or a stash's (its id), the changes' (`work`), the newest stash. */
  node(id: string | null, newest = false): Live | null {
    return this.#of((spots) =>
      spots.some(
        (spot) =>
          (spot.kind === 'commit' && spot.id === id) ||
          (spot.kind === 'work' && id === null) ||
          (spot.kind === 'newStash' && newest),
      ),
    );
  }

  /** What runs that a place shows and can be stopped (Esc), the first. */
  get stoppable(): RunningOp | null {
    return (
      this.#facts().running.find(
        (run) => run.cancellable && !run.cancelled && run.id !== null && this.shown(run.op),
      ) ?? null
    );
  }

  /** A place shows it: the card need not. */
  shown(op: GitOp): boolean {
    return (this.#shown.get(op)?.length ?? 0) > 0;
  }

  /** The place that holds the popup of a failure: the first that shows it. */
  holds(op: GitOp, place: object): boolean {
    return this.#shown.get(op)?.[0] === place;
  }

  /** A place shows an operation until the function it returns is called. Call it in an effect. */
  show(op: GitOp, place: object): () => void {
    // What it reads of the others is no reason for the effect that calls it to run again.
    untrack(() => this.#shown.set(op, [...(this.#shown.get(op) ?? []), place]));
    return () =>
      untrack(() => {
        const rest = (this.#shown.get(op) ?? []).filter((p) => p !== place);
        if (rest.length > 0) this.#shown.set(op, rest);
        else this.#shown.delete(op);
      });
  }
}
