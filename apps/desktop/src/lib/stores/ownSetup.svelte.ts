// The question before a change of the user's own setup (D5): an account that uses the setup of the
// user's own command line changes it for that too. The core refuses such a call until the user
// confirmed it (`ownSetupConfirm`); the one dialog (components/settings/OwnSetup.svelte) asks, once
// per account in a run of the app.

import type { ProfileId, Result } from '$lib/runtime/types';

export class OwnSetupStore {
  /** The account the dialog asks about; null: it is closed. */
  asking = $state.raw<ProfileId | null>(null);
  // Not shown.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #confirmed = new Set<ProfileId>();
  #answer: ((yes: boolean) => void) | null = null;

  /**
   * Runs a call that may change the account's own setup; `confirmed` goes to the core as it is.
   * Null: the user was asked and did not confirm it, so nothing ran.
   */
  async run<T>(
    profileId: ProfileId | null,
    call: (confirmed: boolean) => Promise<Result<T>>,
  ): Promise<Result<T> | null> {
    const known = profileId !== null && this.#confirmed.has(profileId);
    const result = await call(known);
    if (known || profileId === null) return result;
    if (result.status === 'ok' || result.error.code !== 'ownSetupConfirm') return result;
    if (!(await this.#ask(profileId))) return null;
    this.#confirmed.add(profileId);
    return call(true);
  }

  #ask(profileId: ProfileId): Promise<boolean> {
    // One question at a time: an open one is answered with no.
    this.answer(false);
    this.asking = profileId;
    return new Promise((resolve) => (this.#answer = resolve));
  }

  /** The dialog's answer (its click on Change), or that it closed. */
  answer(yes: boolean): void {
    const answer = this.#answer;
    this.#answer = null;
    this.asking = null;
    answer?.(yes);
  }
}
