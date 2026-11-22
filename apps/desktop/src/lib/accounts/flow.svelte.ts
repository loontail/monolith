// The add-account dialog as a small state machine (docs/design/ui-sessions.md 1):
//
//   identity ──[Use it]──────────────────────────────▶ result (adopted)
//      │ [Continue]: profile_create
//      ▼
//   signIn: login terminal (profile_login_start) ──[Check sign-in] / process ends──▶ result
//      ▲                                                                            │
//      └──────────────────────────────[Try again]───────── mismatch / not signed in ┘
//
// Nothing here types into the terminal or answers the CLI's screens (hard constraints 4,
// 10): the user does all of that in the terminal. Cancel closes the terminal; a created
// profile stays as "Needs sign-in" and can be removed in Settings.

import type { ProfilePort, TerminalSize, TerminalSource } from '$lib/runtime/ports';
import type { CommandError, DefaultLoginView, ProfileView, Result, TerminalEvent } from '$lib/runtime/types';
import { defaultColor, defaultLabel, labelProblem, signInOutcome } from './model';

export type FlowStep =
  | { name: 'identity' }
  | {
      name: 'signIn';
      profile: ProfileView;
      terminal: TerminalSource | null;
      /** The login process ended (the user quit it, or it finished). */
      ended: boolean;
      /** The last check found no usable sign-in yet. */
      notYet: boolean;
      /** The view joined a sign-in that was already running (its earlier screen is gone). */
      reattached: boolean;
    }
  | { name: 'result'; profile: ProfileView; adopted: boolean };

export interface FlowHooks {
  /** Profiles changed (created, adopted, signed in): reload the lists. */
  changed(): Promise<void> | void;
}

type Busy = null | 'adopt' | 'create' | 'terminal' | 'check';

export class AddAccountFlow {
  open = $state(false);
  step = $state<FlowStep>({ name: 'identity' });
  label = $state('');
  color = $state('');
  detected = $state<DefaultLoginView | null>(null);
  /** Detection of an existing sign-in is running (it does not block Continue). */
  detecting = $state(false);
  busy = $state<Busy>(null);
  error = $state<CommandError | null>(null);

  readonly #ports: () => ProfilePort;
  readonly #hooks: FlowHooks;
  /** Bumped on every open/close so late answers of an old run are dropped. */
  #run = 0;

  constructor(ports: () => ProfilePort, hooks: FlowHooks) {
    this.#ports = ports;
    this.#hooks = hooks;
  }

  get labelProblem(): 'empty' | 'tooLong' | null {
    return labelProblem(this.label);
  }

  /** The detected existing sign-in can be offered (signed in, not adopted yet). */
  get canAdopt(): boolean {
    return this.detected !== null && this.detected.signIn === 'signedIn' && !this.detected.alreadyAdopted;
  }

  /** Opens at step 1 for a new account; detection of an existing sign-in runs alongside. */
  start(existing: readonly { label: string; color: string }[]): void {
    this.#reset();
    this.label = defaultLabel(existing.map((p) => p.label));
    this.color = defaultColor(existing.map((p) => p.color));
    this.open = true;
    void this.#detect(this.#run);
  }

  /** Opens at the sign-in step for an existing account ("Sign in again"). */
  startSignIn(profile: ProfileView): void {
    this.#reset();
    this.label = profile.profile.label;
    this.color = profile.profile.color;
    this.step = { name: 'signIn', profile, terminal: null, ended: false, notYet: false, reattached: false };
    this.open = true;
  }

  /** [Use it]: adopts the existing sign-in, only on that click. */
  async useExisting(): Promise<void> {
    if (this.busy || !this.canAdopt || this.labelProblem) return;
    const run = this.#run;
    const result = await this.#do('adopt', () => this.#ports().adoptDefault(this.label.trim(), this.color));
    if (run !== this.#run || !result) return;
    this.step = { name: 'result', profile: result, adopted: true };
    await this.#hooks.changed();
  }

  /** [Continue]: creates the profile, then the sign-in step opens its terminal. */
  async continue(): Promise<void> {
    if (this.busy || this.labelProblem || this.step.name !== 'identity') return;
    const run = this.#run;
    const created = await this.#do('create', () => this.#ports().create(this.label.trim(), this.color));
    if (run !== this.#run || !created) return;
    this.step = {
      name: 'signIn',
      profile: created,
      terminal: null,
      ended: false,
      notYet: false,
      reattached: false,
    };
    await this.#hooks.changed();
  }

  /** Starts the login terminal of the sign-in step (the view calls it once it has a size). */
  async openTerminal(size: TerminalSize): Promise<void> {
    const step = this.step;
    if (step.name !== 'signIn' || step.terminal || this.busy) return;
    const run = this.#run;
    this.busy = 'terminal';
    this.error = null;
    // A sign-in still open from before a UI reload continues; otherwise a new one starts.
    const open = step.profile.loginTerminal;
    let result: Result<TerminalSource>;
    try {
      result = open
        ? await this.#ports().loginAttach(open)
        : await this.#ports().loginStart(step.profile.profile.id, size);
    } catch (e) {
      result = {
        status: 'error',
        error: { kind: 'platform', code: null, message: e instanceof Error ? e.message : String(e) },
      };
    }
    // A terminal that arrives after Cancel (or for an old run) is closed at once: its
    // sign-in process must not keep running unseen.
    if (run !== this.#run || this.step.name !== 'signIn') {
      if (result.status === 'ok') result.data.close();
      return;
    }
    this.busy = null;
    if (result.status === 'error') {
      this.error = result.error;
      return;
    }
    this.step = { ...this.step, terminal: result.data, ended: false, notYet: false, reattached: !!open };
  }

  /** Events of the login terminal: its end, and the check the runtime runs after it. */
  onTerminalEvent(event: TerminalEvent): void {
    const step = this.step;
    if (step.name !== 'signIn') return;
    if (event.type === 'exited') this.step = { ...step, ended: true };
    else if (event.type === 'signIn') this.#settle(event.profile);
  }

  /** [Check sign-in]. */
  async checkSignIn(): Promise<void> {
    return this.#check(false);
  }

  /**
   * [Use the new account] on an `identityChanged` result: the user confirms that this
   * profile now signs in to another account than before.
   */
  async acceptNewIdentity(): Promise<void> {
    return this.#check(true);
  }

  async #check(confirmNew: boolean): Promise<void> {
    const step = this.step;
    const profile = step.name === 'identity' ? null : step.profile;
    if (!profile || this.busy) return;
    if (confirmNew && (step.name !== 'result' || profile.signIn !== 'identityChanged')) return;
    const run = this.#run;
    const view = await this.#do('check', () =>
      this.#ports().checkSignIn(profile.profile.id, confirmNew ? { view: profile } : null),
    );
    if (run !== this.#run || !view) return;
    this.#settle(view);
    await this.#hooks.changed();
  }

  /** [Try again]: back to the sign-in step with a fresh terminal. */
  tryAgain(): void {
    const step = this.step;
    if (step.name === 'identity') return;
    if (step.name === 'signIn') step.terminal?.close();
    this.error = null;
    this.step = {
      name: 'signIn',
      profile: step.profile,
      terminal: null,
      ended: false,
      notYet: false,
      reattached: false,
    };
  }

  /** [Cancel] or Esc: closes the terminal and the dialog. */
  cancel(): void {
    const step = this.step;
    if (step.name === 'signIn') step.terminal?.close();
    const changed = step.name !== 'identity';
    this.#reset();
    this.open = false;
    if (changed) void this.#hooks.changed();
  }

  /** [Done] on the result step. */
  finish(): void {
    this.#reset();
    this.open = false;
  }

  #settle(view: ProfileView): void {
    const step = this.step;
    if (step.name === 'identity') return;
    const outcome = signInOutcome(view);
    if (outcome === 'success') {
      if (step.name === 'signIn') step.terminal?.close();
      this.step = { name: 'result', profile: view, adopted: false };
    } else if (outcome === 'notYet' && step.name === 'signIn' && !step.ended) {
      // Still signing in: stay with the terminal.
      this.step = { ...step, profile: view, notYet: true };
    } else {
      if (step.name === 'signIn') step.terminal?.close();
      this.step = { name: 'result', profile: view, adopted: false };
    }
  }

  async #detect(run: number): Promise<void> {
    this.detecting = true;
    try {
      const result = await this.#ports().adoptDefaultDetect();
      if (run !== this.#run) return;
      // A failed detection is not an error of this dialog: the card is just not offered.
      this.detected = result.status === 'ok' ? result.data : null;
    } catch {
      if (run === this.#run) this.detected = null;
    } finally {
      if (run === this.#run) this.detecting = false;
    }
  }

  async #do<T>(busy: Exclude<Busy, null>, run: () => Promise<Result<T>>): Promise<T | null> {
    this.busy = busy;
    this.error = null;
    const token = this.#run;
    try {
      const result = await run();
      if (token !== this.#run) return null;
      if (result.status === 'error') {
        this.error = result.error;
        return null;
      }
      return result.data;
    } catch (e) {
      if (token === this.#run)
        this.error = { kind: 'platform', code: null, message: e instanceof Error ? e.message : String(e) };
      return null;
    } finally {
      if (token === this.#run) this.busy = null;
    }
  }

  #reset(): void {
    this.#run++;
    this.step = { name: 'identity' };
    this.detected = null;
    this.detecting = false;
    this.busy = null;
    this.error = null;
  }
}
