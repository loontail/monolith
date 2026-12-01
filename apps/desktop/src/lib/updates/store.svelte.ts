// The app's own update as the window has it: what the core knows (read at the start, then followed),
// "Check for updates" with what it found, "Restart to update", and the notice the user closed. The
// core asks the feed on its own (updates.rs); nothing here asks without a click.

import type { CommandError } from '$lib/runtime/types';
import { noticeOf, shownKey, type UpdateNotice } from './model';
import type { UpdateState, UpdatesPort } from './port';

export class UpdatesStore {
  state = $state.raw<UpdateState>({ kind: 'none' });
  /** "Check for updates" is on its way. */
  checking = $state(false);
  /** A click's check answered and found nothing newer: About says so. */
  newest = $state(false);
  /** Why the last "Check for updates" got no answer. */
  checkFailed = $state.raw<CommandError | null>(null);
  /** "Restart to update" was clicked and the core has not taken it up yet. */
  starting = $state(false);
  /** The notice the user closed (`shownKey`): it stays away until the update changes. */
  closed = $state<string | null>(null);

  #listening: Promise<void> | null = null;
  readonly #port: () => UpdatesPort;

  constructor(port: () => UpdatesPort) {
    this.#port = port;
  }

  /** What the side bar shows. */
  get notice(): UpdateNotice | null {
    return noticeOf(this.state, this.closed);
  }

  /** Reads the state and follows it from then on (once). */
  load(): Promise<void> {
    this.#listening ??= (async () => {
      await this.#port().listen((state) => this.#take(state));
      const read = await this.#port().state();
      if (read.status === 'ok') this.#take(read.data);
    })();
    return this.#listening;
  }

  #take(state: UpdateState): void {
    this.state = state;
    if (state.kind !== 'none') this.newest = false;
  }

  /** "Check for updates": one request, on the click. */
  async check(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    this.newest = false;
    this.checkFailed = null;
    const asked = await this.#port().check();
    this.checking = false;
    if (asked.status === 'error') {
      this.checkFailed = asked.error;
      return;
    }
    this.#take(asked.data);
    this.newest = asked.data.kind === 'none';
    // A newer version found by the click shows its notice again.
    if (this.closed === shownKey(asked.data)) this.closed = null;
  }

  /**
   * "Restart to update" (also Try again): the core downloads, checks and quits, and says how it goes
   * through the state; a refusal before that is a failure of the same update.
   */
  async install(): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    const asked = await this.#port().install();
    this.starting = false;
    const state = this.state;
    if (asked.status === 'error' && state.kind !== 'failed' && state.kind !== 'none') {
      const { code, message } = asked.error;
      this.state = { kind: 'failed', version: state.version, code: code ?? 'failed', message };
    }
  }

  /** The notice's cross. */
  close(): void {
    this.closed = shownKey(this.state);
  }
}
