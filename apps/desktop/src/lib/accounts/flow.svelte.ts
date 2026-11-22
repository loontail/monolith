// The add-account dialog as a small state machine (docs/design/ui-sessions.md 1,
// docs/design/chat-structured.md 6):
//
//   identity ──[Use it]──────────────────────────────────────────────▶ result (adopted)
//      │ [Continue]: profile_create, then `claude auth login` (same click)
//      ▼
//   signIn (browser): "Continue in your browser" ──login ends, check──────▶ result
//      │ [Open sign-in console] (the CLI needs a console, or the user wants one)
//      ▼
//   signIn (console): the embedded login terminal ──[Check sign-in] / ends─▶ result
//      ▲                                                                     │
//      └────────────────────────────[Try again]──────── mismatch / not signed in
//
// Nothing here reads, pastes or relays codes or tokens (constraint 2), types into the
// console or answers the CLI's screens (constraints 4, 10): the user does that in their
// browser or the console. Cancel ends the login; a created profile stays "Needs sign-in".

import type { ProfilePort, SignInHandle, TerminalSize, TerminalSource } from '$lib/runtime/ports';
import type {
  CommandError,
  DefaultLoginView,
  ProfileView,
  Result,
  SignInEvent,
  TerminalEvent,
} from '$lib/runtime/types';
import { defaultColor, defaultLabel, labelProblem, signInOutcome } from './model';

export type SignInMode = 'browser' | 'console';

export interface SignInStep {
  name: 'signIn';
  profile: ProfileView;
  mode: SignInMode;
  /** The running browser login. */
  handle: SignInHandle | null;
  /** The console (mode `console`). */
  terminal: TerminalSource | null;
  /** The login process ended (the user quit it, or it finished). */
  ended: boolean;
  /** The last check found no usable sign-in yet. */
  notYet: boolean;
  /** The view joined a console sign-in that was already running. */
  reattached: boolean;
  /**
   * The browser sign-in ended without a sign-in (the CLI may need a console: a method
   * choice, a pasted code, a TTY), or this runtime has none: the console is offered.
   */
  needsConsole: boolean;
}

export type FlowStep =
  { name: 'identity' } | SignInStep | { name: 'result'; profile: ProfileView; adopted: boolean };

export interface FlowHooks {
  /** Profiles changed (created, adopted, signed in): reload the lists. */
  changed(): Promise<void> | void;
}

type Busy = null | 'adopt' | 'create' | 'browser' | 'terminal' | 'check';

/** Codes of a runtime without the browser sign-in: the console is offered instead. */
const NO_BROWSER = new Set(['notSupported', 'unknownCommand', 'transportPending', 'runtimeMissing']);

function signInStep(profile: ProfileView, mode: SignInMode): SignInStep {
  return {
    name: 'signIn',
    profile,
    mode,
    handle: null,
    terminal: null,
    ended: false,
    notYet: false,
    reattached: false,
    needsConsole: false,
  };
}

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
  /** The way the user signed in last time (Try again keeps it). */
  #mode: SignInMode = 'browser';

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

  /**
   * "Sign in again" (the user's click): the browser sign-in starts at once. A console
   * sign-in still open after a UI reload is joined instead.
   */
  startSignIn(profile: ProfileView): void {
    this.#reset();
    this.label = profile.profile.label;
    this.color = profile.profile.color;
    this.open = true;
    if (profile.loginTerminal) {
      void this.#rejoin(profile, profile.loginTerminal, this.#run);
      return;
    }
    this.step = signInStep(profile, 'browser');
    void this.#browser(this.#run);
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

  /** [Continue]: creates the profile and starts the CLI's sign-in (the same click). */
  async continue(): Promise<void> {
    if (this.busy || this.labelProblem || this.step.name !== 'identity') return;
    const run = this.#run;
    const created = await this.#do('create', () => this.#ports().create(this.label.trim(), this.color));
    if (run !== this.#run || !created) return;
    this.step = signInStep(created, 'browser');
    void this.#hooks.changed();
    await this.#browser(run);
  }

  /** `claude auth login` without a console; the CLI opens the browser itself. */
  async #browser(run: number): Promise<void> {
    const step = this.step;
    if (step.name !== 'signIn' || step.mode !== 'browser' || step.handle) return;
    this.busy = 'browser';
    this.error = null;
    let result: Result<SignInHandle>;
    try {
      result = await this.#ports().signIn(step.profile.profile.id, (event) => {
        if (run === this.#run) this.onSignInEvent(event);
      });
    } catch (e) {
      result = {
        status: 'error',
        error: { kind: 'platform', code: null, message: e instanceof Error ? e.message : String(e) },
      };
    }
    // A login that starts after Cancel (or for an old run) ends at once.
    if (run !== this.#run || this.step.name !== 'signIn' || this.step.mode !== 'browser') {
      if (result.status === 'ok') result.data.cancel();
      return;
    }
    this.busy = null;
    if (result.status === 'error') {
      if (result.error.code && NO_BROWSER.has(result.error.code))
        this.step = { ...this.step, needsConsole: true };
      else this.error = result.error;
      return;
    }
    this.step = { ...this.step, handle: result.data };
  }

  /** A sign-in still open after a UI reload: joined in the way it runs (browser or console). */
  async #rejoin(profile: ProfileView, terminalId: string, run: number): Promise<void> {
    const mode = await this.#ports().loginMode(terminalId);
    if (run !== this.#run) return;
    if (mode.status === 'ok' && mode.data === 'browser') {
      this.step = signInStep(profile, 'browser');
      const joined = await this.#ports().signInAttach(terminalId, (event) => {
        if (run === this.#run) this.onSignInEvent(event);
      });
      if (run !== this.#run || this.step.name !== 'signIn') return;
      if (joined.status === 'ok') this.step = { ...this.step, handle: joined.data, reattached: true };
      else this.step = { ...this.step, needsConsole: true };
      return;
    }
    this.#mode = 'console';
    this.step = signInStep(profile, 'console');
  }

  /** What the browser sign-in reports: it ended, then the check's result. */
  onSignInEvent(event: SignInEvent): void {
    const step = this.step;
    if (step.name !== 'signIn' || step.mode !== 'browser') return;
    if (event.type === 'exited') {
      this.step = { ...step, ended: true, handle: null };
      return;
    }
    // Not signed in after the login ended: the CLI likely wanted a console. Offer it.
    if (signInOutcome(event.profile) === 'notYet')
      this.step = { ...step, profile: event.profile, ended: true, handle: null, needsConsole: true };
    else this.#settle(event.profile);
    // The runtime checked the sign-in: the account lists show the new state.
    void this.#hooks.changed();
  }

  /** [Open sign-in console]: the browser login ends; the console shows in the dialog. */
  openConsole(): void {
    const step = this.step;
    if (step.name !== 'signIn' || step.mode === 'console') return;
    step.handle?.cancel();
    this.error = null;
    this.busy = null;
    this.#mode = 'console';
    this.step = signInStep(step.profile, 'console');
  }

  /** Starts the console of the sign-in step (the view calls it once it has a size). */
  async openTerminal(size: TerminalSize): Promise<void> {
    const step = this.step;
    if (step.name !== 'signIn' || step.mode !== 'console' || step.terminal || this.busy) return;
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
    if (run !== this.#run || this.step.name !== 'signIn' || this.step.mode !== 'console') {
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

  /** Events of the console: its end, and the check the runtime runs after it. */
  onTerminalEvent(event: TerminalEvent): void {
    const step = this.step;
    if (step.name !== 'signIn' || step.mode !== 'console') return;
    if (event.type === 'exited') this.step = { ...step, ended: true };
    else if (event.type === 'signIn') {
      this.#settle(event.profile);
      void this.#hooks.changed();
    }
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

  /** [Try again]: the sign-in starts again (this click), the same way as last time. */
  tryAgain(): void {
    const step = this.step;
    if (step.name === 'identity') return;
    if (step.name === 'signIn') this.#end(step);
    this.error = null;
    this.busy = null;
    this.step = signInStep({ ...step.profile, loginTerminal: null }, this.#mode);
    if (this.#mode === 'browser') void this.#browser(this.#run);
  }

  /** [Cancel] or Esc: ends the login and closes the dialog. */
  cancel(): void {
    const step = this.step;
    if (step.name === 'signIn') this.#end(step);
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

  #end(step: SignInStep): void {
    step.handle?.cancel();
    step.terminal?.close();
  }

  #settle(view: ProfileView): void {
    const step = this.step;
    if (step.name === 'identity') return;
    const outcome = signInOutcome(view);
    if (outcome === 'notYet' && step.name === 'signIn' && !step.ended) {
      // Still signing in: stay on this step.
      this.step = { ...step, profile: view, notYet: true };
      return;
    }
    if (step.name === 'signIn') this.#end(step);
    this.busy = null;
    this.step = { name: 'result', profile: view, adopted: false };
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
      if (token === this.#run && this.busy === busy) this.busy = null;
    }
  }

  #reset(): void {
    this.#run++;
    this.step = { name: 'identity' };
    this.detected = null;
    this.detecting = false;
    this.busy = null;
    this.error = null;
    this.#mode = 'browser';
  }
}
