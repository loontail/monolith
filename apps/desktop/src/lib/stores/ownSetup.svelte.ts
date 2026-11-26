// The question before something changes the user's own setup (docs/design/redesign/context-tools.md 2.8):
// the account that was adopted from their own login is the same one their terminal and editor use. It
// is asked once per account and run; the core refuses a change that was not asked about.

import { SvelteSet } from 'svelte/reactivity';
import type { ProfileId } from '$lib/runtime/types';

export class OwnSetupStore {
  readonly #isOwn: (id: ProfileId) => boolean;
  readonly #allowed = new SvelteSet<ProfileId>();
  /** The account the question is about; null when nothing is asked. */
  asking = $state<ProfileId | null>(null);
  #answer: ((yes: boolean) => void) | null = null;

  constructor(isOwn: (id: ProfileId) => boolean) {
    this.#isOwn = isOwn;
  }

  /** The account may be changed: it is not the user's own setup, or they said yes. */
  async allows(id: ProfileId): Promise<boolean> {
    if (!this.#isOwn(id) || this.#allowed.has(id)) return true;
    // One question at a time; what asked before has its no.
    this.answer(false);
    this.asking = id;
    return new Promise((resolve) => (this.#answer = resolve));
  }

  /** The user's answer. */
  answer(yes: boolean): void {
    const id = this.asking;
    const answer = this.#answer;
    this.asking = null;
    this.#answer = null;
    if (yes && id) this.#allowed.add(id);
    answer?.(yes);
  }
}
