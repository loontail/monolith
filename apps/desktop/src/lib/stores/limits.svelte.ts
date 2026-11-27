// The plan limits of every account (docs/design/redesign/accounts-settings.md 2.5, 2.10, 6.5): one
// record per account, read once and again whenever the core says it changed, so Settings, the chip,
// the menus and New chat show the same figures. They only inform (hard constraint 5): nothing here
// picks, sorts or suggests an account.

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { limitState, seenAt, type LimitState } from '$lib/accounts/limits';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { AccountLimits, CommandError, ProfileId } from '$lib/runtime/types';

/** Figures this old are asked for again when a menu or the page shows them, ms. */
const FRESH_MS = 60_000;

export class LimitsStore {
  /** The records were read, or could not be. */
  loaded = $state(false);
  /** Why the records could not be read. */
  failed = $state.raw<CommandError | null>(null);
  /** The accounts whose "Check" is on its way. */
  readonly checking = new SvelteSet<ProfileId>();
  /** Why an account's last "Check" failed. */
  readonly checkFailed = new SvelteMap<ProfileId, CommandError>();

  #records = $state.raw<Readonly<Partial<Record<ProfileId, AccountLimits>>>>({});
  /** The clock the states are read by: it moves once a minute while something shows them. */
  #now = $state(Date.now());
  #shown = 0;
  #timer: ReturnType<typeof setInterval> | null = null;
  #listening = false;
  #reading: Promise<void> | null = null;
  #again = false;

  readonly #rt: () => Runtime;

  constructor(rt: () => Runtime) {
    this.#rt = rt;
  }

  get now(): number {
    return this.#now;
  }

  /** An account's record; null before anything was reported. */
  of(id: ProfileId): AccountLimits | null {
    return this.#records[id] ?? null;
  }

  /** What an account's limits come to now. */
  state(id: ProfileId): LimitState {
    return limitState(this.of(id), this.#now);
  }

  /** The states are on screen until the returned function is called. */
  show(): () => void {
    this.#now = Date.now();
    this.#shown += 1;
    this.#timer ??= setInterval(() => (this.#now = Date.now()), 60_000);
    return () => {
      this.#shown -= 1;
      if (this.#shown > 0 || this.#timer === null) return;
      clearInterval(this.#timer);
      this.#timer = null;
    };
  }

  /** Reads every record, and follows the core's changes from then on. */
  load(): Promise<void> {
    if (!this.#rt().available) return Promise.resolve();
    if (!this.#listening) {
      this.#listening = true;
      this.#rt().usage.onChanged(() => void this.load());
    }
    // A change while a read is on its way is in the next one.
    if (this.#reading) {
      this.#again = true;
      return this.#reading;
    }
    this.#reading = this.#read().finally(() => {
      this.#reading = null;
      if (!this.#again) return;
      this.#again = false;
      void this.load();
    });
    return this.#reading;
  }

  async #read(): Promise<void> {
    const result = await call(() => this.#rt().usage.limits());
    if (result.status === 'ok') {
      this.#records = result.data;
      this.#now = Date.now();
      this.failed = null;
    } else this.failed = result.error;
    this.loaded = true;
  }

  /**
   * Fresh figures for what the user opened (a menu, the page): the accounts whose figures are older
   * than a minute. The core asks through a chat that runs, and starts nothing.
   */
  async refresh(ids: readonly ProfileId[]): Promise<void> {
    const now = Date.now();
    const old = ids.filter((id) => now - (seenAt(this.of(id)) ?? 0) > FRESH_MS);
    if (old.length > 0) await call(() => this.#rt().usage.refresh(old));
  }

  /** "Check", on the user's click. */
  async check(id: ProfileId): Promise<void> {
    if (this.checking.has(id)) return;
    this.checking.add(id);
    this.checkFailed.delete(id);
    const result = await call(() => this.#rt().usage.check(id));
    this.checking.delete(id);
    if (result.status === 'ok') {
      this.#records = { ...this.#records, [id]: result.data };
      this.#now = Date.now();
    } else this.checkFailed.set(id, result.error);
  }
}
