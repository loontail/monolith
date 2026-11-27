// Worktree chats (W2-11; brief 6.7, 8.3; docs/design/worktrees.md): the registry the chat header
// reads, the home composer's Worktree toggle and base per project, the dialog of a new worktree
// and the removal dialog. Reads (the plan, the list, the removal checks) run
// when the user turns the toggle on or opens a dialog. Every write is a method a click calls:
// create (git runs the repository's hooks, only after the project's trust, C10), remove
// (after the BG-56 checks) and Open folder (C4). Nothing here fetches, commits or pushes.

import { SvelteMap } from 'svelte/reactivity';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type {
  CommandError,
  ProjectId,
  RemovalCheck,
  Result,
  SessionId,
  Worktree,
  WorktreeBranch,
  WorktreeId,
  WorktreePlan,
} from '$lib/runtime/types';
import { needsTrust } from '$lib/sessions/state';
import { baseOf, canRemove, toggled } from '$lib/worktrees/model';
import type { StartRequest } from './home.svelte';
import type { NoticeKind } from './notices.svelte';
import type { TrustPrompt } from './sessions.svelte';

type Translate = (key: MessageKey, params?: Params) => string;

/** The home composer's Worktree chip in one project. */
export interface HomeWorktree {
  /** The toggle (off by default, brief 8.3). */
  on: boolean;
  /** The base the user picked; null follows the plan's default. */
  base: string | null;
  /** A worktree made for a start that was then refused: the next Send starts in it. */
  ready: WorktreeId | null;
}

const OFF: HomeWorktree = Object.freeze({ on: false, base: null, ready: null });

/** A new worktree, asked for in New chat or in Git. */
export interface NewWorktree {
  projectId: ProjectId;
  /** The listed repository; null: the one the project folder is in. */
  repoId: string | null;
  /** The branch or the commit it starts from; null: the plan's default. */
  start: string | null;
  oncreated: (worktree: Worktree) => unknown;
}

/** The dialog of a new worktree: the plan it shows. */
export interface CreatePrompt {
  request: NewWorktree;
  plan: WorktreePlan | null;
  busy: boolean;
  error: CommandError | null;
}

/** A worktree by its row, or one Monolith did not make, by its folder as its repository lists it. */
export type RemovalTarget = { worktreeId: WorktreeId } | { repoId: string; path: string };

/** The removal dialog. */
export interface RemovalPrompt {
  target: RemovalTarget;
  check: RemovalCheck | null;
  /** The checks that could not run which the user ticked. */
  confirmed: string[];
  busy: boolean;
  error: CommandError | null;
}

/** Git's side of worktrees Monolith did not make; it joins in itself (`$lib/git`). */
export interface ListedWorktrees {
  check(repoId: string, path: string): Promise<Result<RemovalCheck>>;
  /** The checks again when they are others than those `shown`. */
  remove(
    repoId: string,
    path: string,
    confirmed: readonly string[],
    shown: RemovalCheck,
  ): Promise<Result<RemovalCheck | null>>;
}

export interface WorktreeDeps {
  /** The home composer's start (sessions.start): the chat and its first message. */
  start(request: StartRequest): Promise<SessionId | null>;
  /** Opens the trust gate for the project folder (sessions.askTrust). */
  askTrust(projectId: ProjectId, then: TrustPrompt['then'], resume: () => Promise<unknown>): void;
  notify(kind: NoticeKind, text: string): void;
  t: Translate;
}

export class WorktreesStore {
  /** Monolith worktrees by id, removed ones included (their chats still show the branch). */
  readonly byId = new SvelteMap<WorktreeId, Worktree>();
  /** The home composer's chip per project. */
  readonly home = new SvelteMap<ProjectId, HomeWorktree>();
  /** The latest plan per project, and why it could not be read. */
  readonly plans = new SvelteMap<ProjectId, WorktreePlan>();
  readonly planErrors = new SvelteMap<ProjectId, CommandError>();
  create = $state.raw<CreatePrompt | null>(null);
  removal = $state.raw<RemovalPrompt | null>(null);
  loaded = $state(false);
  listed: ListedWorktrees | null = null;

  readonly #rt: () => Runtime;
  readonly #deps: WorktreeDeps;
  #loading: Promise<void> | null = null;
  /** Setups that are due before anything opens them (`onSetup`). */
  #setups: { worktreeId: WorktreeId; projectId: ProjectId }[] = [];
  #opensSetup: ((worktreeId: WorktreeId, projectId: ProjectId) => void) | null = null;

  constructor(rt: () => Runtime, deps: WorktreeDeps) {
    this.#rt = rt;
    this.#deps = deps;
  }

  get(id: WorktreeId | null | undefined): Worktree | undefined {
    return id ? this.byId.get(id) : undefined;
  }

  /** The chat's worktree was removed: the chat can only be read (no resume). */
  isRemoved(id: WorktreeId | null | undefined): boolean {
    return !!this.get(id)?.removedAt;
  }

  /** Reads the registry once (the sidebar glyph and the header ask for it). */
  ensure(): Promise<void> {
    if (this.loaded || !this.#rt().available) return Promise.resolve();
    this.#loading ??= this.reload().finally(() => (this.#loading = null));
    return this.#loading;
  }

  async reload(): Promise<void> {
    const result = await call(() => this.#rt().worktrees.list(null));
    if (result.status !== 'ok') return;
    this.byId.clear();
    for (const w of result.data) this.byId.set(w.id, w);
    this.loaded = true;
  }

  // -------------------------------------------------------------------------------------
  // The home composer's chip

  homeOf(projectId: ProjectId | null): HomeWorktree {
    return (projectId && this.home.get(projectId)) || OFF;
  }

  /** The toggle (the user's click): on reads the plan; a plan that cannot make a worktree
   * turns it off again with the reason on the chip. */
  async setOn(projectId: ProjectId, on: boolean): Promise<void> {
    const current = this.homeOf(projectId);
    this.home.set(projectId, { ...current, on, ready: on ? current.ready : null });
    if (!on) return;
    const plan = await this.loadPlan(projectId);
    if (!plan || plan.problem !== null) this.home.set(projectId, { ...this.homeOf(projectId), on: false });
  }

  setBase(projectId: ProjectId, base: string): void {
    this.home.set(projectId, { ...this.homeOf(projectId), base, ready: null });
  }

  /** The base the chip shows: the pick while the plan offers it, else the plan's default. */
  baseFor(projectId: ProjectId | null): string | null {
    if (!projectId) return null;
    return baseOf(this.plans.get(projectId) ?? null, this.homeOf(projectId).base);
  }

  async loadPlan(projectId: ProjectId): Promise<WorktreePlan | null> {
    const result = await call(() => this.#rt().worktrees.plan(projectId, null));
    if (result.status === 'error') {
      this.planErrors.set(projectId, result.error);
      return null;
    }
    this.planErrors.delete(projectId);
    this.plans.set(projectId, result.data);
    return result.data;
  }

  /** Send goes through the worktree flow (the toggle is on in this project). */
  wants(projectId: ProjectId | null): boolean {
    return this.homeOf(projectId).on;
  }

  /**
   * The home composer's Send with the toggle on: opens the dialog of a new worktree, and the chat
   * starts in it as part of its Create. A worktree made for a start that was refused, or chosen
   * before, is used instead, without the dialog.
   */
  async begin(request: StartRequest): Promise<void> {
    const home = this.homeOf(request.projectId);
    const w = this.get(home.ready);
    if (home.ready && w && !w.removedAt) {
      await this.#startIn(request, home.ready);
      return;
    }
    await this.askCreate({
      projectId: request.projectId,
      repoId: null,
      start: home.base,
      oncreated: (worktree) => {
        this.chatIn(request.projectId, worktree.id);
        return this.#startIn(request, worktree.id);
      },
    });
  }

  /** New chat starts its next chat in this worktree. */
  chatIn(projectId: ProjectId, worktreeId: WorktreeId): void {
    this.home.set(projectId, { ...this.homeOf(projectId), on: true, ready: worktreeId });
  }

  // -------------------------------------------------------------------------------------
  // A new worktree

  /** Opens the dialog with a fresh plan (its name is new per plan). */
  async askCreate(request: NewWorktree): Promise<void> {
    this.create = { request, plan: null, busy: true, error: null };
    await this.#refreshPlan();
  }

  /** "Review folder…": the project folder's trust gate; the plan is read again after it. */
  reviewTrust(): void {
    const prompt = this.create;
    if (!prompt) return;
    this.#deps.askTrust(prompt.request.projectId, 'worktree', () => this.#refreshPlan());
  }

  async #refreshPlan(): Promise<void> {
    const request = this.create?.request;
    if (!request) return;
    const result = await call(() => this.#rt().worktrees.plan(request.projectId, request.repoId));
    if (this.create?.request !== request) return;
    this.create =
      result.status === 'ok'
        ? { ...this.create, plan: result.data, busy: false }
        : { ...this.create, busy: false, error: result.error };
  }

  /**
   * Create (the user's click): git makes the worktree, and what asked for it goes on. A chat in it
   * asks for the new folder's own trust before it starts.
   */
  async confirmCreate(branch: WorktreeBranch, base: string): Promise<boolean> {
    const prompt = this.create;
    if (!prompt?.plan || prompt.busy || prompt.plan.problem !== null || !prompt.plan.trusted) return false;
    const { request, plan } = prompt;
    this.create = { ...prompt, busy: true, error: null };
    // The click accepts the hooks the dialog shows, as they are now.
    const hooks = plan.hooks.map((h) => h.sha);
    const result = await call(() =>
      this.#rt().worktrees.create(request.projectId, request.repoId, branch, base, hooks),
    );
    if (this.create?.request !== request) return false;
    if (result.status === 'error') {
      this.create = { ...this.create, busy: false, error: result.error };
      // Not trusted (any more), a hook changed, or the name was taken meanwhile: a fresh plan.
      const code = result.error.code ?? '';
      if (needsTrust(result.error) || code === 'hooksChanged' || code === 'worktreeExists')
        await this.#refreshPlan();
      return false;
    }
    const { worktree, warning } = result.data;
    this.byId.set(worktree.id, worktree);
    this.create = null;
    if (warning) this.#deps.notify('error', this.#deps.t('worktree.created.warning', { message: warning }));
    await request.oncreated(worktree);
    return true;
  }

  cancelCreate(): void {
    this.create = null;
  }

  async #startIn(request: StartRequest, worktreeId: WorktreeId): Promise<void> {
    const started = await this.#deps.start({
      ...request,
      worktreeId,
      onStarted: (id) => {
        // The worktree has its chat now; the next Send makes a new one.
        this.home.set(request.projectId, { ...this.homeOf(request.projectId), ready: null });
        request.onStarted?.(id);
      },
    });
    if (started) this.home.set(request.projectId, { ...this.homeOf(request.projectId), ready: null });
  }

  // -------------------------------------------------------------------------------------
  // The setup of a new worktree (git-profiles.md 6.16)

  /**
   * The first chat of a worktree started and its project has a command for new worktrees: what opens
   * it (the terminal panel, `onSetup`) is told, now or once it is there. The command is the core's.
   */
  setupDue(worktreeId: WorktreeId, projectId: ProjectId): void {
    if (this.#opensSetup) this.#opensSetup(worktreeId, projectId);
    else this.#setups.push({ worktreeId, projectId });
  }

  /** What opens a worktree's setup; setups that were due meanwhile open at once. */
  onSetup(open: (worktreeId: WorktreeId, projectId: ProjectId) => void): void {
    this.#opensSetup = open;
    for (const due of this.#setups.splice(0)) open(due.worktreeId, due.projectId);
  }

  // -------------------------------------------------------------------------------------
  // Removal and Open folder

  /** "Remove worktree…": the dialog opens and the checks run (a read). */
  async openRemoval(target: RemovalTarget): Promise<void> {
    this.removal = { target, check: null, confirmed: [], busy: true, error: null };
    await this.#check(target, null);
  }

  async #check(target: RemovalTarget, error: CommandError | null): Promise<void> {
    const result = await this.#checkOf(target);
    const prompt = this.removal;
    if (prompt?.target !== target) return;
    if (result.status === 'ok') this.#checked(prompt, result.data, error);
    else this.removal = { ...prompt, busy: false, error: result.error };
  }

  #checkOf(target: RemovalTarget): Promise<Result<RemovalCheck>> {
    if ('worktreeId' in target) return call(() => this.#rt().worktrees.removalCheck(target.worktreeId));
    const { listed } = this;
    return listed
      ? listed.check(target.repoId, target.path)
      : Promise.resolve({ status: 'error', error: { kind: 'notFound', code: 'gone', message: target.path } });
  }

  #checked(prompt: RemovalPrompt, check: RemovalCheck, error: CommandError | null): void {
    const confirmed = prompt.confirmed.filter((c) => check.needsConfirm.includes(c));
    this.removal = { ...prompt, check, confirmed, busy: false, error };
  }

  toggleConfirm(id: string): void {
    const prompt = this.removal;
    if (!prompt?.check) return;
    this.removal = { ...prompt, confirmed: toggled(prompt.confirmed, id, prompt.check.needsConfirm) };
  }

  canRemove(): boolean {
    const p = this.removal;
    return !!p && canRemove(p.check, p.confirmed, p.busy);
  }

  /** Remove (the user's click): the core runs the checks again before git removes it. */
  async confirmRemove(): Promise<boolean> {
    const prompt = this.removal;
    if (!prompt?.check || !this.canRemove()) return false;
    const { target, confirmed } = prompt;
    const branch = prompt.check.branch ?? '';
    this.removal = { ...prompt, busy: true, error: null };
    const result: Result<unknown> =
      'worktreeId' in target
        ? await call(() => this.#rt().worktrees.remove(target.worktreeId, [...confirmed]))
        : await this.#removeListed(target, confirmed, prompt.check);
    if (this.removal?.target !== target) return false;
    if (result.status === 'error') {
      // What the dialog showed was stale: show the fresh checks with the refusal.
      this.removal = { ...this.removal, busy: true };
      await this.#check(target, result.error);
      return false;
    }
    if (result.data !== null && 'repoId' in target) {
      this.#checked(this.removal, result.data as RemovalCheck, null);
      return false;
    }
    this.removal = null;
    await this.reload();
    if (branch !== '') this.#deps.notify('info', this.#deps.t('worktree.removed', { branch }));
    return true;
  }

  #removeListed(
    { repoId, path }: { repoId: string; path: string },
    confirmed: readonly string[],
    shown: RemovalCheck,
  ): Promise<Result<RemovalCheck | null>> {
    const gone: Result<never> = { status: 'error', error: { kind: 'notFound', code: 'gone', message: path } };
    return this.listed?.remove(repoId, path, confirmed, shown) ?? Promise.resolve(gone);
  }

  cancelRemoval(): void {
    this.removal = null;
  }

  async openFolder(worktreeId: WorktreeId): Promise<void> {
    const result = await call(() => this.#rt().worktrees.openFolder(worktreeId));
    if (result.status === 'error')
      this.#deps.notify('error', this.#deps.t('worktree.openFailed', { message: result.error.message }));
  }
}
