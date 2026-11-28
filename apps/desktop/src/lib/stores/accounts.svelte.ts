// The AI accounts: the core's views of them, read
// again whenever it says one changed, what the user does with them, and the account a new chat starts
// under. Accounts are identities, never capacity: nothing here reads a limit, and no action is offered
// because of one or of an error (hard constraint 5).

import { resolveAccount } from '$lib/accounts/resolve';
import type { ProjectId, SessionListItem } from '$lib/ipc/client';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type {
  AccountLook,
  CliInfo,
  CommandError,
  ProfileId,
  ProfileView,
  Result,
  RuntimeStatus,
} from '$lib/runtime/types';
import type { LinkStore } from './link.svelte';

/** What a dialog asks about an account. */
export type AccountQuestion = 'signOut' | 'remove' | 'useIt' | 'signInAgain';

export interface AccountDialog {
  kind: AccountQuestion;
  id: ProfileId;
  /** Where the sign-in shows that follows `signInAgain`. */
  place: 'dialog' | 'card';
}

export interface AccountsDeps {
  rt(): Runtime;
  link(): LinkStore;
  /** The chats carry their account's name and colour. */
  reloadSessions(): Promise<void>;
}

export class AccountsStore {
  /** The core's views (`profiles_list`), in the order they were linked. */
  views = $state.raw<ProfileView[]>([]);
  /** Why they could not be read. */
  failed = $state.raw<CommandError | null>(null);
  /** The account the last chat of each project started under. */
  memory = $state.raw<Readonly<Partial<Record<ProjectId, ProfileId>>>>({});
  /** The question that is open. */
  dialog = $state.raw<AccountDialog | null>(null);
  /** Its answer is on its way. */
  busy = $state(false);
  /** Why it was not done. */
  refused = $state.raw<CommandError | null>(null);
  /** They were asked for once, whatever the answer. */
  #settled = $state(false);
  #listening = false;
  /** The accounts whose facts were asked of the CLI in this run. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
  #learnt = new Set<ProfileId>();
  /** Reads asked for, and the last one: an answer older than another is no news. */
  #reads = 0;
  #latest: { n: number; done: Promise<void> } | null = null;

  readonly #deps: AccountsDeps;

  constructor(deps: AccountsDeps) {
    this.#deps = deps;
  }

  /** Every account, removed ones last. */
  get list(): ProfileView[] {
    return [...this.views].sort((a, b) => Number(a.removed) - Number(b.removed));
  }

  /** The accounts that were not removed, in the order they were linked. */
  get live(): ProfileView[] {
    return this.views.filter((v) => !v.removed);
  }

  /** The list is known: the runtime answered once, or there is none to ask. */
  get ready(): boolean {
    return !this.#deps.rt().available || this.#settled;
  }

  view(id: ProfileId | null | undefined): ProfileView | undefined {
    return id ? this.views.find((v) => v.profile.id === id) : undefined;
  }

  // ---- Reading ----

  /** The accounts and the projects' memory, read again whenever the core says one changed. */
  async load(): Promise<void> {
    if (!this.#deps.rt().available) return;
    if (!this.#listening) {
      this.#listening = true;
      this.#deps.rt().profiles.onChanged(() => void this.reload());
    }
    await this.reload();
  }

  /**
   * Reads them again. Reads overlap (the core's changes, two switches turned at once): the answer
   * of the last one asked for is what shows, an earlier one that comes later is no news, and its
   * caller waits for that last one.
   */
  reload(): Promise<void> {
    if (!this.#deps.rt().available) return Promise.resolve();
    const n = ++this.#reads;
    const done = this.#read(n);
    this.#latest = { n, done };
    return done;
  }

  async #read(n: number): Promise<void> {
    const [views, memory] = await Promise.all([
      call(() => this.#deps.rt().profiles.list()),
      call(() => this.#deps.rt().profiles.projectAccounts()),
    ]);
    if (n !== this.#reads) {
      const latest = this.#latest;
      if (latest && latest.n > n) await latest.done;
      return;
    }
    if (views.status === 'ok') {
      this.views = views.data;
      this.failed = null;
    } else this.failed = views.error;
    if (memory.status === 'ok') this.memory = memory.data;
    this.#settled = true;
  }

  /**
   * What the CLI's own `auth status` says of a signed-in account whose e-mail is not known in this
   * run (its page in Settings is shown): asked once per run and account, as "Check sign-in" asks it.
   * Its answer is the account's view like any check's; a refusal (another step of the account runs)
   * leaves it as it was.
   */
  async learn(id: ProfileId): Promise<void> {
    const view = this.view(id);
    if (!view || view.removed || view.signIn !== 'signedIn' || view.email || this.#learnt.has(id)) return;
    this.#learnt.add(id);
    const result = await call(() => this.#deps.rt().profiles.checkSignIn(id, null));
    if (result.status === 'ok') this.#take(result.data);
  }

  /** The account a new chat in `project` starts under; `pick`: the draft's own. */
  resolve(
    pick: ProfileId | null,
    project: ProjectId | null,
    chats: readonly SessionListItem[],
  ): ProfileView | null {
    return resolveAccount({ views: this.views, pick, project, memory: this.memory, chats });
  }

  // ---- What the user does ----

  /** Links a new account; `then`: what asked for it wants it. */
  openLink(then: ((id: ProfileId) => void) | null = null): void {
    this.#deps.link().open(then);
  }

  /** The account's sign-in; with running chats after a question. */
  async signInAgain(id: ProfileId, place: 'dialog' | 'card' = 'dialog'): Promise<void> {
    const link = this.#deps.link();
    if (!link.busy(id)) {
      // Whether its chats run now.
      await this.reload();
      const view = this.view(id);
      if (!view || view.removed) return;
      if (view.runningSessions > 0) {
        this.ask('signInAgain', id, place);
        return;
      }
    }
    link.again(id, place);
  }

  /**
   * "Chats may continue in" of an organization's account: the user's switch for one target.
   * What the core said when it did not take it.
   */
  async setContinue(from: ProfileId, to: ProfileId, on: boolean): Promise<CommandError | null> {
    const result = await call(() => this.#deps.rt().profiles.continueSet(from, to, on));
    await this.reload();
    return result.status === 'error' ? result.error : null;
  }

  /** Renames; what the core said when it did not. */
  async rename(id: ProfileId, label: string): Promise<CommandError | null> {
    const result = await call(() => this.#deps.rt().profiles.rename(id, label.trim()));
    if (result.status === 'error') return result.error;
    this.#take(result.data);
    await this.#deps.reloadSessions();
    return null;
  }

  /** Its colour and its sign; what the core said when it did not take them. */
  async setLook(id: ProfileId, look: AccountLook): Promise<CommandError | null> {
    const before = this.view(id)?.profile.color;
    const result = await call(() => this.#deps.rt().profiles.setLook(id, look));
    if (result.status === 'error') return result.error;
    this.#take(result.data);
    // The chats carry their account's colour; its sign they take from here.
    if (result.data.profile.color !== before) await this.#deps.reloadSessions();
    return null;
  }

  ask(kind: AccountQuestion, id: ProfileId, place: 'dialog' | 'card' = 'dialog'): void {
    this.refused = null;
    this.dialog = { kind, id, place };
    // Whether its chats run now.
    void this.reload();
  }

  dismiss(): void {
    if (this.busy) return;
    this.dialog = null;
    this.refused = null;
  }

  /** "Yes" in the open question; a failure stays in it. */
  async confirm(): Promise<void> {
    const asked = this.dialog;
    const view = this.view(asked?.id);
    if (!asked || !view || this.busy) return;
    const stop = view.runningSessions > 0;
    const { profiles } = this.#deps.rt();
    if (asked.kind === 'signInAgain') {
      this.dialog = null;
      this.#deps.link().again(asked.id, asked.place, stop);
      return;
    }
    this.busy = true;
    this.refused = null;
    const result: Result<ProfileView | null> = await call<ProfileView | null>(() => {
      if (asked.kind === 'signOut') return profiles.logout(asked.id, stop);
      if (asked.kind === 'remove') return profiles.remove(asked.id, stop);
      return profiles.checkSignIn(asked.id, { view });
    });
    await this.reload();
    if (result.status === 'ok' && asked.kind === 'remove') await this.#deps.reloadSessions();
    this.busy = false;
    if (result.status === 'ok') this.dialog = null;
    else this.refused = result.error;
  }

  #take(view: ProfileView): void {
    // A read that was asked for before this answer would put the account back as it was.
    this.#reads += 1;
    this.views = this.views.map((v) => (v.profile.id === view.profile.id ? view : v));
  }
}

/**
 * The installed CLI as `cli_status` reports it (Settings › About, linking an account), and the
 * runtime's own state (`runtime_status`).
 */
export class CliStore {
  info = $state.raw<CliInfo | null>(null);
  runtime = $state.raw<RuntimeStatus | null>(null);
  error = $state.raw<CommandError | null>(null);
  loading = $state(false);

  readonly #rt: () => Runtime;

  constructor(rt: () => Runtime) {
    this.#rt = rt;
  }

  get available(): boolean {
    return this.#rt().available;
  }

  async loadRuntime(): Promise<void> {
    if (!this.#rt().available) return;
    const result = await call(() => this.#rt().cli.runtime());
    if (result.status === 'ok') this.runtime = result.data;
  }

  async load(): Promise<void> {
    if (!this.#rt().available || this.loading) return;
    this.loading = true;
    try {
      const result = await call(() => this.#rt().cli.status());
      if (result.status === 'ok') {
        this.info = result.data;
        this.error = null;
      } else this.error = result.error;
    } finally {
      this.loading = false;
    }
  }
}
