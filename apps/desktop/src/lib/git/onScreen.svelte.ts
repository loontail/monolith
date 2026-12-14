// The checkout a view shows when another one is picked (the Git tab's, the Changes panel's): the one
// before stays on screen, as it was, until the other's first reads are here, and then the other
// shows whole; never its spinners in between. One that has been read shows at once, and so does the
// first a view shows: its own waits are all there is.

import { Held } from '@monolith/design-system/hold.svelte';
import type { RepoState } from './repo.svelte';

/** Where a checkout shows: the tab draws its names and its graph too, the panel its state alone. */
export type ShownWhere = 'tab' | 'panel';

/** What a view of a checkout needs before it shows: answers, or the failures that stand for them. */
export function firstRead(repo: RepoState, where: ShownWhere): boolean {
  const state = repo.detail !== null || repo.error !== null;
  if (where === 'panel') return state;
  const names = repo.refs !== null || repo.refsError !== null;
  // The graph's first rows: a read under way for none is the last one asked of it.
  return state && names && repo.graph.state !== 'loading';
}

export class OnScreen {
  readonly #asked: () => RepoState | null;
  readonly #held: Held<{ repo: RepoState | null }>;

  constructor(asked: () => RepoState | null, where: ShownWhere) {
    this.#asked = asked;
    this.#held = new Held(() => {
      const repo = asked();
      return repo === null || firstRead(repo, where) ? { repo } : null;
    });
  }

  /** The checkout on screen. */
  get repo(): RepoState | null {
    const asked = this.#asked();
    if (asked === null || !this.#held.pending) return asked;
    // Where none showed before, the one asked for shows its own waits.
    return this.#held.value?.repo ?? asked;
  }

  /** Another checkout was picked and is read: the one before is on screen meanwhile. */
  get switching(): boolean {
    return this.repo !== this.#asked();
  }
}
