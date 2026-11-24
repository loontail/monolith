// Accounts (profiles) with their sign-in state, and the actions of Settings › Accounts
// (docs/design/ui-sessions.md 1, brief 5.4). Accounts are identities, never capacity: no
// action here is ever offered because of a limit or an error (hard constraint 5).

import { AddAccountFlow } from '$lib/accounts/flow.svelte';
import { viewFromProfile } from '$lib/accounts/model';
import { defaultProfile } from '$lib/chats';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { Profile } from '$lib/ipc/client';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type {
  CliInfo,
  CommandError,
  ProfileId,
  ProfileView,
  Result,
  RuntimeStatus,
} from '$lib/runtime/types';
import type { NoticeStore } from './notices.svelte';

export interface ProfileList {
  readonly profiles: readonly Profile[];
  reloadProfiles(): Promise<void>;
}

type Translate = (key: MessageKey, params?: Params) => string;

export type AccountAction = 'update' | 'logout' | 'remove';

export class AccountsStore {
  /** Views from the runtime (`profiles_list`); empty without it. */
  views = $state.raw<ProfileView[]>([]);
  /** The account an action runs for, and which action. */
  busy = $state.raw<{ id: ProfileId; action: AccountAction } | null>(null);
  /** A re-sign-in that replaces the login the user's own terminal uses, waiting for "yes". */
  reloginConfirm = $state.raw<ProfileView | null>(null);
  /** The views were asked for once (`load`), whatever the answer. */
  #settled = $state(false);
  readonly flow: AddAccountFlow;

  readonly #rt: () => Runtime;
  readonly #list: ProfileList;
  readonly #notices: NoticeStore;
  readonly #t: Translate;

  constructor(rt: () => Runtime, list: ProfileList, notices: NoticeStore, t: Translate) {
    this.#rt = rt;
    this.#list = list;
    this.#notices = notices;
    this.#t = t;
    this.flow = new AddAccountFlow(() => this.#rt().profiles, { changed: () => this.reload() });
  }

  /** Adding and signing in need the session runtime. */
  get canAdd(): boolean {
    return this.#rt().available;
  }

  /** Every account, removed ones last. */
  get list(): ProfileView[] {
    const views = this.#rt().available ? this.views : this.#list.profiles.map(viewFromProfile);
    return [...views].sort((a, b) => Number(a.removed) - Number(b.removed));
  }

  /**
   * The accounts the footer, the composer and the home steps list (profiles.md T2-T4): every
   * account that was not removed, with its live sign-in state (`profiles_list`), never the
   * pin's.
   */
  get live(): ProfileView[] {
    return this.list.filter((v) => !v.removed);
  }

  /** The live list is known: the runtime answered once (or there is no runtime to ask). */
  get ready(): boolean {
    return !this.#rt().available || this.#settled;
  }

  /** The account new chats start with: the saved choice unless removed (`defaultProfile`). */
  defaultView(saved: string | null): ProfileView | null {
    return defaultProfile(this.live, saved);
  }

  view(id: ProfileId): ProfileView | undefined {
    return this.list.find((v) => v.profile.id === id);
  }

  async load(): Promise<void> {
    if (!this.#rt().available) return;
    try {
      const result = await call(() => this.#rt().profiles.list());
      if (result.status === 'ok') this.views = result.data;
    } finally {
      this.#settled = true;
    }
  }

  /** Both lists: the views here and the raw profiles of the sidebar and composer. */
  async reload(): Promise<void> {
    await Promise.all([this.load(), this.#list.reloadProfiles()]);
  }

  openAdd(): void {
    this.flow.start(this.list.map((v) => ({ label: v.profile.label, color: v.profile.color })));
  }

  /** Signing in again; for the adopted default login only after the user confirmed. */
  signInAgain(view: ProfileView): void {
    if (view.reloginReplacesSystemLogin) {
      this.reloginConfirm = view;
      return;
    }
    this.flow.startSignIn(view);
  }

  confirmSignInAgain(): void {
    const view = this.reloginConfirm;
    this.reloginConfirm = null;
    if (view) this.flow.startSignIn(view);
  }

  cancelSignInAgain(): void {
    this.reloginConfirm = null;
  }

  async update(id: ProfileId, label: string, color: string): Promise<boolean> {
    return this.#act(
      id,
      'update',
      () => this.#rt().profiles.update(id, label.trim(), color),
      'account.error.update',
    );
  }

  async logout(id: ProfileId): Promise<boolean> {
    return this.#act(id, 'logout', () => this.#rt().profiles.logout(id), 'account.error.logout');
  }

  async remove(id: ProfileId): Promise<boolean> {
    return this.#act(id, 'remove', () => this.#rt().profiles.remove(id), 'account.error.remove');
  }

  async #act<T>(id: ProfileId, action: AccountAction, run: () => Promise<Result<T>>, errorKey: MessageKey) {
    if (this.busy) return false;
    this.busy = { id, action };
    try {
      const result = await call(run);
      if (result.status === 'error') {
        this.#notices.push('error', this.#t(errorKey, { message: errorText(result.error) }));
        return false;
      }
      await this.reload();
      return true;
    } finally {
      this.busy = null;
    }
  }
}

function errorText(error: CommandError): string {
  return error.message || error.code || error.kind;
}

/**
 * The installed CLI as `cli_status` reports it (Settings › Command line, the DEV tag), and
 * the runtime's own state (`runtime_status`: its warnings join the title bar's).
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
