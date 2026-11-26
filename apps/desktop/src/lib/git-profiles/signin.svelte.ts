// The Connect dialog's state (docs/design/redesign/git-profiles.md 2.2): which host, how it signs
// in, and where a running sign-in is. One flow at a time; its events come from the core (GP-2), the
// user's answers go back to it. A token typed here is handed over once and forgotten.

import type {
  AgainRequest,
  CommandError,
  ConnectRequest,
  FlowAnswer,
  GitHostView,
  GitProfileView,
  HostKind,
  HostOptions,
  HostsPort,
  SignInEvent,
  SignInMethod,
} from './contract';
import { ADDRESS, firstFreeKind, kindOfAddress, readAddress, type AddressProblem } from './model';

/** Where the dialog starts (a repository's "Sign in", a changed host key). */
export interface Prefill {
  readonly kind?: HostKind;
  readonly address?: string;
  /** The repository the sign-in is for. */
  readonly repo?: string;
  readonly method?: SignInMethod;
  /** An unknown SSH host key ("Connect"): the sign-in starts at once and stops at the host key. */
  readonly step?: 'hostKey';
}

/** What the dialog shows. */
export type FlowStep =
  | { readonly kind: 'form' }
  | { readonly kind: 'starting' }
  | { readonly kind: 'browser' }
  | { readonly kind: 'window' }
  | { readonly kind: 'code'; readonly code: string; readonly url: string }
  | { readonly kind: 'account'; readonly accounts: readonly string[] }
  | {
      readonly kind: 'hostKey';
      readonly algorithm: string;
      readonly fingerprint: string;
      readonly published: boolean;
    }
  | { readonly kind: 'checking' }
  | { readonly kind: 'other'; readonly expected: string; readonly actual: string };

export interface FlowFailure {
  readonly code: string;
  readonly message: string;
}

/** How long the typing of an address pauses before its options are read, ms. */
const TYPING_MS = 300;

/** The steps in which the dialog waits: a sign-in takes ten minutes at most (6.10), the core ends it. */
export const RUNNING_STEPS: readonly FlowStep['kind'][] = ['starting', 'browser', 'window', 'checking'];

export class HostFlow {
  open = $state(false);
  /** The profile the host is for. */
  profileId = $state<string | null>(null);
  /** "Sign in again": that host, without the grid. */
  againHost = $state.raw<GitHostView | null>(null);
  kind = $state<HostKind>('github');
  address = $state('');
  method = $state<SignInMethod | null>(null);
  account = $state<string | null>(null);
  token = $state('');
  user = $state('');
  sshKeyId = $state<string | null>(null);
  /** The sign-in shows a code instead of opening the browser. */
  device = $state(false);
  /** The last sign-in waited for the browser. */
  sawBrowser = $state(false);
  options = $state.raw<HostOptions | null>(null);
  /** Why the ways to sign in could not be read (a banned host, an address the core refuses). */
  optionsFailed = $state.raw<CommandError | null>(null);
  step = $state.raw<FlowStep>({ kind: 'form' });
  failure = $state.raw<FlowFailure | null>(null);
  /** The account chosen in the step "Which account". */
  chosen = $state<string | null>(null);
  /** Set when a host was connected: its row takes the focus. */
  done = $state.raw<GitHostView | null>(null);
  /** The repository the sign-in is for, where a repository asked. */
  repo = $state<string | null>(null);

  #flowId: number | null = null;
  #asked = 0;
  /** The sign-in starts as soon as the ways to sign in are read ("Connect" of an unknown host key). */
  #startOnRead = false;
  #typing: ReturnType<typeof setTimeout> | undefined;
  readonly #port: () => HostsPort;
  readonly #ondone: (host: GitHostView) => void;

  constructor(port: () => HostsPort, ondone: (host: GitHostView) => void) {
    this.#port = port;
    this.#ondone = ondone;
  }

  get running(): boolean {
    return RUNNING_STEPS.includes(this.step.kind);
  }

  /** What is wrong with the address; null while it is empty or right. */
  get addressProblem(): AddressProblem | null {
    if (this.againHost) return null;
    const read = readAddress(this.kind, this.address);
    return 'problem' in read && read.problem !== 'empty' ? read.problem : null;
  }

  /** The address as the core takes it. */
  get readAddress(): string | null {
    if (this.againHost) return this.againHost.address;
    const read = readAddress(this.kind, this.address);
    return 'address' in read ? read.address : null;
  }

  /** The methods to choose from: with one there is no row. */
  get methods(): readonly SignInMethod[] {
    return this.options?.methods ?? [];
  }

  /** How it signs in: the one chosen, else the default of this computer. */
  get chosenMethod(): SignInMethod | null {
    return this.method ?? this.options?.defaultMethod ?? this.methods[0] ?? null;
  }

  /** The words of the primary button. */
  get primary(): 'signIn' | 'connect' | 'continue' | 'trust' | 'tryAgain' | 'use' {
    if (this.step.kind === 'account') return 'continue';
    if (this.step.kind === 'hostKey') return 'trust';
    if (this.step.kind === 'other') return 'use';
    if (this.failure) return 'tryAgain';
    const method = this.chosenMethod;
    if (method === 'sshKey' || method === 'token' || this.account !== null) return 'connect';
    return 'signIn';
  }

  /** Everything the request needs is there. */
  get ready(): boolean {
    if (this.running || this.readAddress === null) return false;
    const method = this.chosenMethod;
    if (!method) return false;
    if (method === 'token' && this.token.trim() === '') return false;
    // Signing in again, the user of a token is the one the host has unless another is typed.
    const userNeeded = this.kind === 'https' || this.kind === 'bitbucket';
    if (method === 'token' && userNeeded && !this.againHost && this.user.trim() === '') return false;
    return true;
  }

  /** Connect a host to a profile: the grid starts at the first kind it has not connected. */
  connect(profile: GitProfileView, prefill: Prefill = {}): void {
    this.#reset();
    this.profileId = profile.id;
    this.repo = prefill.repo ?? null;
    const kind =
      prefill.kind ?? (prefill.address ? kindOfAddress(prefill.address) : null) ?? firstFreeKind(profile);
    this.#kind(kind, prefill.address);
    if (prefill.step === 'hostKey') {
      this.method = 'sshKey';
      this.#startOnRead = true;
    } else if (prefill.method) this.method = prefill.method;
    this.open = true;
    void this.#readOptions();
  }

  /**
   * "Sign in again", "Check", "Replace token": the same dialog without the grid. `prefill.method`:
   * another way than the host's (a sign-in that cannot list pull requests starts on an access
   * token). An unknown host key starts the check at once when the host signs in with an SSH key;
   * another way is only offered, the user changes it with a click.
   */
  again(profile: GitProfileView, host: GitHostView, prefill: Pick<Prefill, 'method' | 'step'> = {}): void {
    this.#reset();
    this.profileId = profile.id;
    this.againHost = host;
    this.kind = host.kind;
    this.address = host.address;
    this.method = prefill.method ?? (prefill.step === 'hostKey' ? 'sshKey' : host.method);
    this.sshKeyId = host.ssh?.key?.fingerprint ?? null;
    this.#startOnRead = prefill.step === 'hostKey' && this.method === host.method;
    this.open = true;
    void this.#readOptions();
  }

  /** Another tile: its default address, unless the user typed one. */
  choose(kind: HostKind): void {
    if (this.running || kind === this.kind) return;
    this.#startOnRead = false;
    this.#kind(kind);
    void this.#readOptions();
  }

  /**
   * The address was edited: its options are read again once the typing pauses (for GitHub the core
   * asks Git Credential Manager which accounts it has).
   */
  edited(): void {
    this.failure = null;
    this.#startOnRead = false;
    clearTimeout(this.#typing);
    this.#typing = setTimeout(() => void this.#readOptions(), TYPING_MS);
  }

  #kind(kind: HostKind, address?: string): void {
    const typed = this.address.trim();
    const wasDefault = Object.values(ADDRESS).some((a) => a.value === typed);
    this.kind = kind;
    if (address !== undefined) this.address = address;
    else if (typed === '' || wasDefault) this.address = ADDRESS[kind].value;
    this.method = null;
    this.account = null;
    this.token = '';
    this.user = '';
    this.sshKeyId = null;
    this.device = false;
    this.sawBrowser = false;
    this.failure = null;
  }

  async #readOptions(): Promise<void> {
    const port = this.#port();
    const address = this.readAddress;
    const asked = ++this.#asked;
    if (!this.profileId || address === null) {
      this.options = null;
      this.optionsFailed = null;
      this.#startOnRead = false;
      return;
    }
    const read = await port.options(this.profileId, this.kind, address);
    if (asked !== this.#asked) return;
    const start = this.#startOnRead;
    this.#startOnRead = false;
    if (read.status === 'ok') {
      this.options = read.data;
      this.optionsFailed = null;
      if (this.method !== null && !read.data.methods.includes(this.method)) this.method = null;
      // Only with the way it was opened for: SSH may not be on this computer.
      if (start && this.method !== null && this.ready) await this.submit();
    } else {
      this.options = null;
      this.optionsFailed = read.error;
    }
  }

  /** The primary button. */
  async submit(): Promise<void> {
    const port = this.#port();
    const step = this.step;
    if (step.kind === 'account' && this.chosen)
      return this.#answer({ kind: 'account', account: this.chosen });
    if (step.kind === 'hostKey') return this.#answer({ kind: 'trustHostKey' });
    if (step.kind === 'other') return this.#answer({ kind: 'useActual' });
    if (!this.ready || !this.profileId) return;
    this.failure = null;
    this.sawBrowser = false;
    this.step = { kind: 'starting' };
    const onEvent = (event: SignInEvent) => this.#hear(event);
    const started = this.againHost
      ? await port.again(this.againHost.id, this.#againRequest(this.againHost), onEvent)
      : await port.connect(this.profileId, this.#request(), onEvent);
    // The token is handed over: the field forgets it.
    this.token = '';
    if (started.status === 'error') {
      if (this.step.kind === 'starting') this.#fail(started.error.code ?? 'failed', started.error.message);
      return;
    }
    this.#flowId = started.data;
  }

  #request(): ConnectRequest {
    const method = this.chosenMethod ?? 'credentialManager';
    return {
      kind: this.kind,
      address: this.readAddress ?? this.address,
      method,
      account: this.account,
      token: method === 'token' ? this.token : null,
      user: method === 'token' && this.user.trim() !== '' ? this.user.trim() : null,
      sshKeyId: method === 'sshKey' ? this.sshKeyId : null,
      device: this.device,
      repo: this.repo,
    };
  }

  #againRequest(host: GitHostView): AgainRequest {
    const method = this.chosenMethod ?? host.method;
    return {
      token: method === 'token' ? this.token : null,
      user: method === 'token' && this.user.trim() !== '' ? this.user.trim() : null,
      method: method === host.method ? null : method,
      sshKeyId: method === 'sshKey' ? this.sshKeyId : null,
      device: this.device,
    };
  }

  async #answer(answer: FlowAnswer): Promise<void> {
    const port = this.#port();
    if (this.#flowId === null) return;
    this.step = { kind: 'checking' };
    const sent = await port.answer(this.#flowId, answer);
    if (sent.status === 'error') this.#fail(sent.error.code ?? 'failed', sent.error.message);
  }

  #hear(event: SignInEvent): void {
    if (!this.open) return;
    switch (event.kind) {
      case 'browser':
        this.sawBrowser = true;
        this.step = { kind: 'browser' };
        break;
      case 'window':
      case 'checking':
        this.step = { kind: event.kind };
        break;
      case 'code':
        this.step = { kind: 'code', code: event.code, url: event.url };
        break;
      case 'chooseAccount':
        this.chosen = event.accounts[0] ?? null;
        this.step = { kind: 'account', accounts: event.accounts };
        break;
      case 'hostKey':
        this.step = {
          kind: 'hostKey',
          algorithm: event.algorithm,
          fingerprint: event.fingerprint,
          published: event.published,
        };
        break;
      case 'otherAccount':
        this.step = { kind: 'other', expected: event.expected, actual: event.actual };
        break;
      case 'done':
        this.#flowId = null;
        this.done = event.host;
        this.open = false;
        this.#ondone(event.host);
        break;
      case 'failed':
        this.#flowId = null;
        // A cancelled sign-in shows nothing.
        if (event.code === 'cancelled') this.step = { kind: 'form' };
        else this.#fail(event.code, event.message);
        break;
    }
  }

  #fail(code: string, message: string): void {
    this.#flowId = null;
    this.step = { kind: 'form' };
    this.failure = { code, message };
  }

  /** "Use an access token" after a failure that offers it. */
  use(method: SignInMethod): void {
    this.method = method;
    this.device = false;
    this.failure = null;
  }

  /** "Use a code instead" after a browser sign-in to GitHub that failed. */
  get offersCode(): boolean {
    return this.failure !== null && this.sawBrowser && this.kind === 'github' && !this.device;
  }

  useCode(): void {
    this.device = true;
    this.failure = null;
  }

  /** Cancel, Esc: a running sign-in is ended first. */
  async cancel(): Promise<void> {
    const port = this.#port();
    const id = this.#flowId;
    this.open = false;
    this.#flowId = null;
    this.token = '';
    if (id !== null) await port.cancel(id);
  }

  #reset(): void {
    clearTimeout(this.#typing);
    this.#startOnRead = false;
    this.#flowId = null;
    this.againHost = null;
    this.options = null;
    this.optionsFailed = null;
    this.step = { kind: 'form' };
    this.failure = null;
    this.done = null;
    this.chosen = null;
    this.address = '';
    this.#kind('github');
  }
}
