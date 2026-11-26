// The question before something changes the user's own setup (docs/design/redesign/context-tools.md 2.8):
// the account that was adopted from their own login is the same one their terminal and editor use. It
// is asked once per account and run (components/settings/OwnSetup.svelte); the core refuses a change
// that was not asked about (`ownSetupConfirm`).

import { SvelteSet } from 'svelte/reactivity';
import type { ProfileId, Result } from '$lib/runtime/types';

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
    return this.#ask(id);
  }

  /**
   * Runs a call of the core that may change the account's own setup, with what the user said so far
   * (`confirmed`). Where the core refuses it as the user's own setup, the question is asked and the
   * call runs once more with the answer. Null: the user said no, so nothing ran.
   */
  async run<T>(
    id: ProfileId | null,
    call: (confirmed: boolean) => Promise<Result<T>>,
  ): Promise<Result<T> | null> {
    const known = id !== null && this.#allowed.has(id);
    const result = await call(known);
    if (known || id === null) return result;
    if (result.status === 'ok' || result.error.code !== 'ownSetupConfirm') return result;
    if (!(await this.#ask(id))) return null;
    return call(true);
  }

  #ask(id: ProfileId): Promise<boolean> {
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
