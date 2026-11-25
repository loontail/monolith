// The question before something changes the user's own setup (docs/design/redesign/context-tools.md 2.8):
// an account that uses the setup of the user's own command line changes it for that too. It is asked
// once per account and run of the app; the core refuses such a change until the user confirmed it
// (`ownSetup` from the settings writer, `ownSetupConfirm` from the CLI's commands). The one dialog is
// components/settings/OwnSetup.svelte.

import { SvelteSet } from 'svelte/reactivity';
import type { ProfileId, Result } from '$lib/runtime/types';

/** The core's refusals of a change that was not confirmed. */
const NOT_CONFIRMED: ReadonlySet<string> = new Set(['ownSetup', 'ownSetupConfirm']);

export class OwnSetupStore {
  readonly #isOwn: (id: ProfileId) => boolean;
  readonly #allowed = new SvelteSet<ProfileId>();
  /** The account the question is about; null when nothing is asked. */
  asking = $state<ProfileId | null>(null);
  #answer: ((yes: boolean) => void) | null = null;

  constructor(isOwn: (id: ProfileId) => boolean = () => false) {
    this.#isOwn = isOwn;
  }

  /** The user confirmed it for the account in this run. */
  confirmed(id: ProfileId): boolean {
    return this.#allowed.has(id);
  }

  /** The account may be changed: it is not the user's own setup, or they said yes. */
  async allows(id: ProfileId): Promise<boolean> {
    if (!this.#isOwn(id) || this.#allowed.has(id)) return true;
    return this.#ask(id);
  }

  /**
   * Runs a call that may change the account's own setup; `confirmed` goes to the core as it is.
   * When the core says the account is the user's own setup after all, the user is asked and the
   * call runs once more. Null: the user was asked and did not confirm it, so nothing ran.
   */
  async run<T>(
    profileId: ProfileId | null,
    call: (confirmed: boolean) => Promise<Result<T>>,
  ): Promise<Result<T> | null> {
    if (profileId === null) return call(false);
    if (!(await this.allows(profileId))) return null;
    const known = this.#allowed.has(profileId);
    const result = await call(known);
    if (known || result.status === 'ok' || !NOT_CONFIRMED.has(result.error.code ?? '')) return result;
    if (!(await this.#ask(profileId))) return null;
    return call(true);
  }

  #ask(id: ProfileId): Promise<boolean> {
    // One question at a time; what asked before has its no.
    this.answer(false);
    this.asking = id;
    return new Promise((resolve) => (this.#answer = resolve));
  }

  /** The user's answer (Change), or that the dialog closed. */
  answer(yes: boolean): void {
    const id = this.asking;
    const answer = this.#answer;
    this.asking = null;
    this.#answer = null;
    if (yes && id) this.#allowed.add(id);
    answer?.(yes);
  }
}
