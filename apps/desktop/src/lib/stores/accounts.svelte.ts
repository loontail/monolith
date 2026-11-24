// Accounts (profiles) with their sign-in state, and the actions of Settings › Accounts
// (docs/design/ui-sessions.md 1, brief 5.4). Accounts are identities, never capacity: no
// action here is ever offered because of a limit or an error (hard constraint 5).

import { AddAccountFlow } from '$lib/accounts/flow.svelte';
import { viewFromProfile } from '$lib/accounts/model';
import {
  accountContradiction,
  defaultProfile,
  resolveAccount,
  type AccountInputs,
  type AccountReason,
} from '$lib/chats';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { Profile, SessionListItem } from '$lib/ipc/client';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import {
  NO_ACCOUNT_SETTINGS,
  type AccountKind,
  type AccountSettings,
  type CliInfo,
  type CommandError,
  type FolderRule,
  type ProfileFeature,
  type ProfileId,
  type ProfileView,
  type ProjectId,
  type Result,
  type RuntimeStatus,
  type SessionId,
  type TerminalCommand,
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
  /** The folder rules and the project defaults (W3-04): what new chats start with. */
  settings = $state.raw<AccountSettings>(NO_ACCOUNT_SETTINGS);
  /** The chat whose "Continue in a terminal…" dialog is open. */
  terminalFor = $state<SessionId | null>(null);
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

  /** The project's own default account, if it has one (it may have been removed since). */
  projectDefault(projectId: ProjectId | null): ProfileId | null {
    if (!projectId) return null;
    return this.settings.projectDefaults.find((d) => d.projectId === projectId)?.profileId ?? null;
  }

  /** What `resolveAccount` reads, for a new chat in `project` (the home composer). */
  inputs(
    pick: ProfileId | null,
    project: { id: ProjectId; path: string } | null,
    chats: readonly SessionListItem[],
    saved: string | null,
  ): AccountInputs<ProfileView> {
    return {
      views: this.list,
      pick,
      project,
      projectDefaults: this.settings.projectDefaults,
      rules: this.settings.rules,
      chats,
      saved,
    };
  }

  /** A new chat's account and why (profiles.md 3.2): never from usage, limits or errors. */
  resolve(inputs: AccountInputs<ProfileView>): { view: ProfileView; reason: AccountReason } | null {
    return resolveAccount(inputs);
  }

  contradiction(inputs: AccountInputs<ProfileView>) {
    return accountContradiction(inputs);
  }

  async load(): Promise<void> {
    if (!this.#rt().available) return;
    try {
      const [result] = await Promise.all([call(() => this.#rt().profiles.list()), this.loadSettings()]);
      if (result.status === 'ok') this.views = result.data;
    } finally {
      this.#settled = true;
    }
  }

  /** The views only (Settings › Accounts reads them again when it opens). */
  async loadViews(): Promise<void> {
    if (!this.#rt().available) return;
    const result = await call(() => this.#rt().profiles.list());
    if (result.status === 'ok') this.views = result.data;
  }

  async loadSettings(): Promise<void> {
    if (!this.#rt().available) return;
    const result = await call(() => this.#rt().profiles.accountSettings());
    if (result.status === 'ok') this.settings = result.data;
  }

  /**
   * "Use <account> for every new chat in <project>" (the user's click; null clears it). It
   * never changes the global default.
   */
  async setProjectDefault(projectId: ProjectId, profileId: ProfileId | null): Promise<boolean> {
    const result = await call(() => this.#rt().profiles.setProjectDefault(projectId, profileId));
    if (result.status === 'error') {
      this.#notices.push(
        'error',
        this.#t('account.error.projectDefault', { message: errorText(result.error) }),
      );
      return false;
    }
    this.settings = result.data;
    return true;
  }

  /** Saves the folder rules; returns the refusal (shown in the editor) or null. */
  async setRules(rules: FolderRule[]): Promise<CommandError | null> {
    const result = await call(() => this.#rt().profiles.setRules(rules));
    if (result.status === 'error') return result.error;
    this.settings = result.data;
    return null;
  }

  /** The kind the user confirms, with the organization answers. */
  async setKind(id: ProfileId, kind: AccountKind, zdr: boolean | null, hipaa: boolean | null) {
    const result = await call(() => this.#rt().profiles.setKind(id, kind, zdr, hipaa));
    if (result.status === 'error') {
      this.#notices.push('error', this.#t('account.error.kind', { message: errorText(result.error) }));
      return false;
    }
    const view = result.data;
    this.views = this.views.map((v) => (v.profile.id === id ? view : v));
    return true;
  }

  /**
   * A switch the user set for an account ("Show Claude's checklist", W3-01c): from each of
   * its chats' next start. False when it was refused (a notice says why).
   */
  async setFeature(id: ProfileId, feature: ProfileFeature, on: boolean): Promise<boolean> {
    const result = await call(() => this.#rt().profiles.setFeature(id, feature, on));
    if (result.status === 'error') {
      this.#notices.push('error', this.#t('account.error.feature', { message: errorText(result.error) }));
      return false;
    }
    const view = result.data;
    this.views = this.views.map((v) => (v.profile.id === id ? view : v));
    return true;
  }

  /** "Continue in a terminal…": the command lines for the chat (a read). */
  terminalCommand(id: SessionId): Promise<Result<TerminalCommand>> {
    return call(() => this.#rt().sessions.terminalCommand(id));
  }

  openTerminal(id: SessionId): void {
    this.terminalFor = id;
  }

  closeTerminal(): void {
    this.terminalFor = null;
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
