// A sign-in of the CLI on screen: a new account
// that is linked, or an account that signs in again. The CLI does it, in the browser or in its own
// console; nothing here reads, pastes or relays codes or tokens (constraint 2), types into the console
// or answers the CLI's screens (constraints 4, 10). A new account exists once the core stored it; until
// then Cancel, Esc and a closed window leave nothing.

import { defaultLabel, labelProblem, type LabelProblem } from '$lib/accounts/names';
import { nextAccountColor } from '@monolith/design-system/identity';
import { call } from '$lib/runtime';
import type {
  LinkRun,
  Runtime,
  SignInHandler,
  SignInMode,
  SignInRun,
  TerminalSize,
  TerminalSource,
} from '$lib/runtime/ports';
import type {
  AccountLook,
  CommandError,
  LinkEnd,
  ProfileId,
  ProfileView,
  Result,
  SignInEvent,
} from '$lib/runtime/types';

/** How long "Finish signing in in your browser" stands before it offers other ways, ms. */
export const SLOW_MS = 20_000;

export type LinkState =
  /** Nothing was started: the form of a new account. */
  | 'form'
  /** The CLI is started. */
  | 'starting'
  | 'browser'
  | 'console'
  | 'checking'
  | 'notFinished'
  | 'wrongKind'
  | 'refused'
  | 'failed';

/**
 * What an account's own sign-in that `failed` came to: its check could not run, or it is signed in
 * in a way that cannot be used. Null: it did not start (the message says why), or it is a link's.
 */
export type SignInFailure = 'check' | 'unusable';

/** States in which a sign-in runs. */
const RUNNING: ReadonlySet<LinkState> = new Set(['starting', 'browser', 'console', 'checking']);

export interface LinkDeps {
  rt(): Runtime;
  /** The names of the accounts there are. */
  labels(): readonly string[];
  /** Their colours: a new one takes the first none of them has. */
  colors(): readonly string[];
  view(id: ProfileId): ProfileView | undefined;
  /** An account was linked or signed in: the lists are read again before `done`. */
  changed(): Promise<void>;
  /** A new account is there, or an account's sign-in ended in another state than before. */
  done(id: ProfileId, linked: boolean): void;
  /** A cancelled link's folder could not be signed out or deleted now; the next start does it. */
  cleanupLater(label: string, reason: string): void;
}

/** What to do once a new account is linked, besides showing it. */
type Then = (id: ProfileId) => void;

export class LinkStore {
  /** `link`: a new account; `again`: the account `account`. Null: nothing. */
  kind = $state<'link' | 'again' | null>(null);
  account = $state<ProfileId | null>(null);
  /** Where an account's sign-in shows: in a dialog, or in its card in Settings. */
  place = $state<'dialog' | 'card'>('dialog');
  state = $state<LinkState>('form');
  label = $state('');
  /** How the new account looks: its colour and its sign or emoji, as the form chose them. */
  look = $state.raw<AccountLook>({ color: '', glyph: 'initial', emoji: null, letters: null });
  /** The core refused the name. */
  taken = $state(false);
  /** Why it failed. */
  message = $state<string | null>(null);
  /** What an account's own sign-in that failed came to. */
  failure = $state<SignInFailure | null>(null);
  /** The browser takes long: other ways are offered. */
  slow = $state(false);
  terminal = $state.raw<TerminalSource | null>(null);

  readonly #deps: LinkDeps;
  /** Which sign-in: an earlier one's late answers are not this one's. */
  #run = 0;
  /** Which account: what was cancelled stays out of what was opened after it. */
  #flow = 0;
  #running: SignInRun | null = null;
  #linkId: string | null = null;
  /** The running chats of the account stop, the user said so. */
  #stopChats = false;
  #then: Then | null = null;
  #slowTimer: ReturnType<typeof setTimeout> | null = null;
  /** The sign-in whose console was asked for. */
  #consoleAsked = -1;
  /** The last cancel: the next link waits for it. */
  #closing: Promise<unknown> = Promise.resolve();

  constructor(deps: LinkDeps) {
    this.#deps = deps;
  }

  /** Linking and signing in need the session runtime. */
  get available(): boolean {
    return this.#deps.rt().available;
  }

  /** A sign-in runs. */
  get running(): boolean {
    return this.kind !== null && RUNNING.has(this.state);
  }

  /** An account is being signed in, or linked under this name. */
  busy(id: ProfileId): boolean {
    return this.kind === 'again' && this.account === id && this.running;
  }

  get problem(): LabelProblem | null {
    return this.taken ? 'taken' : labelProblem(this.label, this.#deps.labels());
  }

  // ---- A new account ----

  /**
   * The form; where one is open already, that stays. `then`: what asked for it wants the account.
   * One sign-in at a time: while an account's own runs, that one comes forward instead.
   */
  open(then: Then | null = null): void {
    if (!this.available) return;
    if (this.kind === 'link') {
      this.#then = then ?? this.#then;
      return;
    }
    if (this.running) {
      this.place = 'dialog';
      return;
    }
    if (this.kind === 'again') this.cancel();
    this.#reset();
    this.#then = then;
    this.kind = 'link';
    this.label = defaultLabel(this.#deps.labels());
    this.look = {
      color: nextAccountColor(this.#deps.colors()),
      glyph: 'initial',
      emoji: null,
      letters: null,
    };
  }

  edit(label: string): void {
    this.label = label;
    this.taken = false;
  }

  /** The form's colour or sign of the new account. */
  restyle(change: Partial<AccountLook>): void {
    if (this.kind === 'link' && this.state === 'form') this.look = { ...this.look, ...change };
  }

  /** "Sign in": the CLI's sign-in in the browser. */
  async signIn(): Promise<void> {
    if (this.kind === 'link' && (this.state !== 'form' || this.problem !== null)) return;
    await this.#start({ mode: 'browser' });
  }

  // ---- An account again ----

  /** The account's sign-in again; `stopChats`: the user said its running chats may end. */
  again(id: ProfileId, place: 'dialog' | 'card' = 'dialog', stopChats = false): void {
    if (!this.available) return;
    if (this.running) {
      // One sign-in at a time: the one that runs comes forward.
      this.place = this.account === id ? place : 'dialog';
      return;
    }
    if (this.kind !== null) this.cancel();
    this.#reset();
    this.kind = 'again';
    this.account = id;
    this.place = place;
    this.#stopChats = stopChats;
    void this.#start({ mode: 'browser' });
  }

  // ---- Both ----

  /** "Open again": the browser's sign-in from the start. */
  openAgain(): Promise<void> {
    return this.#start({ mode: 'browser' });
  }

  /** "Try again", the way it was tried last. */
  async tryAgain(): Promise<void> {
    if (this.kind === 'link' && this.#linkId === null) {
      // Nothing was made yet: the form, with what is wrong with it.
      this.state = 'form';
      this.message = null;
      this.failure = null;
      if (this.problem === null) await this.signIn();
      return;
    }
    await this.openAgain();
  }

  /** "Use a console": its view says how large it is, then `useConsole` starts it. */
  askConsole(): void {
    if (this.kind === null) return;
    this.place = 'dialog';
    this.#calm();
    this.message = null;
    this.failure = null;
    this.state = 'console';
    this.terminal = null;
  }

  async useConsole(size: TerminalSize): Promise<void> {
    if (this.state !== 'console' || this.terminal || this.#consoleAsked === this.#run) return;
    // Once per console: its view may ask again before it is there.
    this.#consoleAsked = this.#run + 1;
    await this.#start({ mode: 'console', ...size });
  }

  /** Cancel, Esc, a closed window: the sign-in ends, and a link leaves nothing. */
  cancel(): void {
    const linkId = this.#linkId;
    const running = this.#running;
    const kind = this.kind;
    const label = this.label.trim();
    this.#reset();
    if (kind === 'link' && linkId !== null) this.#cancelLink(linkId, label);
    else running?.cancel();
  }

  /** The core ends the link; what it could not clean up now is said. */
  #cancelLink(linkId: string, label: string): void {
    this.#closing = call(() => this.#deps.rt().profiles.linkCancel(linkId)).then(async (result) => {
      if (result.status === 'error' && result.error.code === 'linkCleanupLater')
        this.#deps.cleanupLater(label, result.error.message);
      await this.#deps.changed();
    });
  }

  /** After a UI reload: the sign-in that still runs is on screen again. */
  async resume(): Promise<void> {
    if (!this.available || this.kind !== null) return;
    const status = await call(() => this.#deps.rt().profiles.linkStatus());
    if (this.kind !== null || status.status === 'error' || !status.data) return;
    const link = status.data;
    this.#reset();
    this.kind = 'link';
    this.#linkId = link.linkId;
    this.label = link.label;
    if (link.phase === 'ended') this.#ended(link.end ?? 'failed', link.message);
    else {
      this.state = link.phase;
      await this.#attach(link.terminalId);
    }
  }

  /** After a UI reload: an account's own sign-in. */
  async resumeAccount(view: ProfileView): Promise<void> {
    if (!this.available || this.kind !== null || view.loginTerminal === null) return;
    this.#reset();
    this.kind = 'again';
    this.account = view.profile.id;
    this.state = 'browser';
    await this.#attach(view.loginTerminal);
  }

  async #attach(terminalId: string | null): Promise<void> {
    const run = this.#run;
    const joined = terminalId
      ? await call(() => this.#deps.rt().profiles.signInAttach(terminalId, this.#handler(run)))
      : null;
    if (run !== this.#run) return;
    if (joined?.status === 'ok') {
      this.#running = joined.data;
      this.terminal = joined.data.terminal;
      if (this.state !== 'checking') this.state = joined.data.terminal ? 'console' : 'browser';
      this.#watch();
    } else this.#ended('notFinished', null);
  }

  async #start(mode: SignInMode): Promise<void> {
    const kind = this.kind;
    if (kind === null) return;
    this.#calm();
    const before = this.#running;
    const run = (this.#run += 1);
    this.#running = null;
    this.message = null;
    this.failure = null;
    if (mode.mode === 'browser') {
      this.terminal = null;
      this.state = 'starting';
    }
    const { rt } = this.#deps;
    const on = this.#handler(run);
    const label = this.label.trim();
    let result: Result<SignInRun | LinkRun>;
    if (kind === 'link') {
      await this.#closing;
      if (run !== this.#run) return;
      const linkId = this.#linkId;
      result = await call<LinkRun>(() =>
        linkId === null
          ? rt().profiles.linkStart(label, this.look, mode, on)
          : rt().profiles.linkRetry(linkId, mode, on),
      );
    } else {
      const id = this.account as ProfileId;
      // One sign-in of an account at a time: the one before ends first.
      before?.cancel();
      result = await this.#signIn(id, mode, on);
    }
    if (run !== this.#run) {
      // Cancelled, or started anew, while it started.
      if (result.status === 'ok') this.#drop(kind, label, result.data);
      return;
    }
    if (result.status === 'error') {
      this.#refused(result.error);
      return;
    }
    if ('linkId' in result.data) this.#linkId = result.data.linkId;
    this.#running = result.data;
    this.terminal = result.data.terminal;
    if (this.state === 'starting') this.state = 'browser';
    this.#watch();
  }

  #drop(kind: 'link' | 'again', label: string, run: SignInRun | LinkRun): void {
    if (kind === 'link' && 'linkId' in run) {
      // Cancelled before the core said which link it is.
      if (this.#linkId !== run.linkId) this.#cancelLink(run.linkId, label);
    } else run.cancel();
  }

  /** The account's sign-in, as soon as the one before is over in the core. */
  async #signIn(id: ProfileId, mode: SignInMode, on: SignInHandler): Promise<Result<SignInRun>> {
    const run = this.#run;
    for (let tries = 0; ; tries++) {
      const result = await call(() => this.#deps.rt().profiles.signIn(id, mode, this.#stopChats, on));
      const busy = result.status === 'error' && result.error.code === 'signInRunning';
      if (!busy || tries >= 40 || run !== this.#run) return result;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  #watch(): void {
    if (this.state !== 'browser') return;
    const run = this.#run;
    this.#slowTimer = setTimeout(() => {
      if (run === this.#run && this.state === 'browser') this.slow = true;
    }, SLOW_MS);
  }

  #calm(): void {
    if (this.#slowTimer !== null) clearTimeout(this.#slowTimer);
    this.#slowTimer = null;
    this.slow = false;
  }

  #handler(run: number): SignInHandler {
    const flow = this.#flow;
    return (event) => {
      // The account is stored, whichever of the link's sign-ins worked.
      if (event.type === 'linked') {
        if (flow === this.#flow) void this.#linked(event.profile.profile.id);
      } else this.#on(run, event);
    };
  }

  #on(run: number, event: Exclude<SignInEvent, { type: 'linked' }>): void {
    if (run !== this.#run || this.kind === null) return;
    if (event.type === 'exited') {
      this.#calm();
      this.terminal = null;
      this.state = 'checking';
    } else if (event.type === 'linkEnded')
      this.#ended(
        event.code,
        event.message,
        this.kind === 'again' && event.code === 'failed' ? 'check' : null,
      );
    else void this.#checked(event.profile);
  }

  async #linked(id: ProfileId): Promise<void> {
    const then = this.#then;
    this.#reset();
    await this.#deps.changed();
    then?.(id);
    this.#deps.done(id, true);
  }

  /** The check of an account that signed in again. */
  async #checked(view: ProfileView): Promise<void> {
    await this.#deps.changed();
    if (view.signIn === 'signedIn' || view.signIn === 'identityChanged') {
      this.#reset();
      this.#deps.done(view.profile.id, false);
    } else if (view.signIn === 'mismatch')
      this.#ended(view.wrongKind ? 'wrongKind' : 'failed', view.message, view.wrongKind ? null : 'unusable');
    else this.#ended('notFinished', null);
  }

  #ended(end: LinkEnd, message: string | null, failure: SignInFailure | null = null): void {
    this.#calm();
    this.#running = null;
    this.terminal = null;
    this.message = message;
    this.failure = failure;
    this.state = end;
  }

  #refused(error: CommandError): void {
    if (this.kind === 'link' && (error.code === 'labelTaken' || error.code === 'labelInvalid')) {
      this.taken = error.code === 'labelTaken';
      this.state = 'form';
      return;
    }
    // It was linked by the sign-in before: `linked` says so.
    if (error.code === 'noLink') this.#linkId = null;
    this.#ended('failed', error.message);
  }

  #reset(): void {
    this.#run += 1;
    this.#flow += 1;
    this.#calm();
    this.#running = null;
    this.#linkId = null;
    this.#then = null;
    this.#stopChats = false;
    this.kind = null;
    this.account = null;
    this.place = 'dialog';
    this.state = 'form';
    this.label = '';
    this.look = { color: '', glyph: 'initial', emoji: null, letters: null };
    this.taken = false;
    this.message = null;
    this.failure = null;
    this.terminal = null;
  }
}
