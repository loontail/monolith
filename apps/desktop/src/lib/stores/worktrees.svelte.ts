// Worktree chats (W2-11; brief 6.7, 8.3; docs/design/worktrees.md): the registry the sidebar
// and the chat header read, the home composer's Worktree toggle and base per project, the
// create dialog and the removal dialog. Reads (the plan, the list, the removal checks) run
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
  SessionId,
  Worktree,
  WorktreeId,
  WorktreePlan,
} from '$lib/runtime/types';
import { needsTrust } from '$lib/sessions/state';
import { baseOf, canCreate, canRemove, toggled } from '$lib/worktrees/model';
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

/** The create dialog: the plan it shows, and the start that continues after Create. */
export interface CreatePrompt {
  request: StartRequest;
  plan: WorktreePlan | null;
  base: string | null;
  busy: boolean;
  error: CommandError | null;
}

/** The removal dialog. */
export interface RemovalPrompt {
  worktreeId: WorktreeId;
  check: RemovalCheck | null;
  /** The checks that could not run which the user ticked. */
  confirmed: string[];
  busy: boolean;
  error: CommandError | null;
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

  readonly #rt: () => Runtime;
  readonly #deps: WorktreeDeps;
  #loading: Promise<void> | null = null;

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
    const result = await call(() => this.#rt().worktrees.plan(projectId));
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
   * The home composer's Send with the toggle on: opens the create dialog with a fresh plan
   * (its name is new per plan). A worktree made for a start that was refused is used again
   * instead, without the dialog.
   */
  async begin(request: StartRequest): Promise<void> {
    const ready = this.homeOf(request.projectId).ready;
    const w = this.get(ready);
    if (ready && w && !w.removedAt) {
      await this.#startIn(request, ready);
      return;
    }
    const home = this.homeOf(request.projectId);
    this.create = { request, plan: null, base: home.base, busy: true, error: null };
    const plan = await this.loadPlan(request.projectId);
    if (this.create?.request !== request) return;
    this.create = {
      ...this.create,
      plan,
      base: baseOf(plan, this.create.base),
      busy: false,
      error: plan ? null : (this.planErrors.get(request.projectId) ?? null),
    };
  }

  pickBase(base: string): void {
    if (this.create) this.create = { ...this.create, base, error: null };
    if (this.create) this.setBase(this.create.request.projectId, base);
  }

  /** "Review folder…": the project folder's trust gate; the plan is read again after it. */
  reviewTrust(): void {
    const prompt = this.create;
    if (!prompt) return;
    this.#deps.askTrust(prompt.request.projectId, 'worktree', () => this.#refreshPlan());
  }

  async #refreshPlan(): Promise<void> {
    const prompt = this.create;
    if (!prompt) return;
    const plan = await this.loadPlan(prompt.request.projectId);
    if (this.create?.request !== prompt.request) return;
    this.create = { ...this.create, plan: plan ?? this.create.plan, base: baseOf(plan, this.create.base) };
  }

  canCreate(): boolean {
    const p = this.create;
    return !!p && canCreate(p.plan, p.base, p.busy);
  }

  /**
   * Create (the user's click): git makes the worktree, then the chat starts in it with the
   * typed text as its first message, both part of this click. The new worktree's folder asks
   * for its own trust before the chat starts (the trust gate continues the start).
   */
  async confirmCreate(): Promise<boolean> {
    const prompt = this.create;
    if (!prompt?.plan || !this.canCreate() || !prompt.base) return false;
    const { request, plan, base } = prompt;
    this.create = { ...prompt, busy: true, error: null };
    // The click accepts the hooks the dialog shows, as they are now.
    const hooks = plan.hooks.map((h) => h.sha);
    const result = await call(() => this.#rt().worktrees.create(request.projectId, base, plan.branch, hooks));
    if (this.create?.request !== request) return false;
    if (result.status === 'error') {
      // Not trusted (any more), a hook changed, or the name was taken meanwhile: show the fresh plan.
      const fresh =
        needsTrust(result.error) || ['hooksChanged', 'worktreeExists'].includes(result.error.code ?? '')
          ? await this.loadPlan(request.projectId)
          : null;
      this.create = { ...this.create, plan: fresh ?? plan, busy: false, error: result.error };
      return false;
    }
    const { worktree, warning } = result.data;
    this.byId.set(worktree.id, worktree);
    this.loaded = true;
    this.create = null;
    if (warning) this.#deps.notify('error', this.#deps.t('worktree.created.warning', { message: warning }));
    this.home.set(request.projectId, { ...this.homeOf(request.projectId), ready: worktree.id });
    await this.#startIn(request, worktree.id);
    return true;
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

  cancelCreate(): void {
    this.create = null;
  }

  // -------------------------------------------------------------------------------------
  // Removal and Open folder

  /** "Remove worktree…": the dialog opens and the checks run (a read). */
  async openRemoval(worktreeId: WorktreeId): Promise<void> {
    this.removal = { worktreeId, check: null, confirmed: [], busy: true, error: null };
    await this.#check(worktreeId, null);
  }

  async #check(worktreeId: WorktreeId, error: CommandError | null): Promise<void> {
    const result = await call(() => this.#rt().worktrees.removalCheck(worktreeId));
    const prompt = this.removal;
    if (prompt?.worktreeId !== worktreeId) return;
    this.removal =
      result.status === 'ok'
        ? {
            ...prompt,
            check: result.data,
            confirmed: prompt.confirmed.filter((c) => result.data.needsConfirm.includes(c)),
            busy: false,
            error,
          }
        : { ...prompt, busy: false, error: result.error };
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
    const { worktreeId } = prompt;
    const branch = prompt.check.branch ?? '';
    this.removal = { ...prompt, busy: true, error: null };
    const result = await call(() => this.#rt().worktrees.remove(worktreeId, prompt.confirmed));
    if (this.removal?.worktreeId !== worktreeId) return false;
    if (result.status === 'error') {
      // What the dialog showed was stale: show the fresh checks with the refusal.
      this.removal = { ...this.removal, busy: true };
      await this.#check(worktreeId, result.error);
      return false;
    }
    this.removal = null;
    await this.reload();
    this.#deps.notify('info', this.#deps.t('worktree.removed', { branch }));
    return true;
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
