// Worktree chats (W2-11; brief 6.7, 8.3; docs/design/worktrees.md): the registry the chat header and
// New chat's project menu read (docs/design/redesign/chat.md 2.10, H16), the dialog of a new
// worktree and the removal dialog. Reads (the plan, the list, the removal checks) run when the user
// opens a menu or a dialog. Every write is a method a click calls: create (git runs the repository's
// hooks, only after the project's trust, C10), remove (after the BG-56 checks) and Open folder (C4).
// Nothing here fetches, commits or pushes.

import { SvelteMap } from 'svelte/reactivity';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type {
  CommandError,
  ProjectId,
  RemovalCheck,
  Worktree,
  WorktreeId,
  WorktreePlan,
} from '$lib/runtime/types';
import { needsTrust } from '$lib/sessions/state';
import { baseOf, canCreate, canRemove, toggled } from '$lib/worktrees/model';
import type { NoticeKind } from './notices.svelte';
import type { TrustPrompt } from './sessions.svelte';

type Translate = (key: MessageKey, params?: Params) => string;

/** The dialog of a new worktree: the plan it shows, and what goes on after Create. */
export interface CreatePrompt {
  projectId: ProjectId;
  /** The worktree exists: New chat picks it. */
  oncreated: (worktree: Worktree) => void;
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
  /** Opens the trust gate for the project folder (sessions.askTrust). */
  askTrust(projectId: ProjectId, then: TrustPrompt['then'], resume: () => Promise<unknown>): void;
  notify(kind: NoticeKind, text: string): void;
  t: Translate;
}

export class WorktreesStore {
  /** Monolith worktrees by id, removed ones included (their chats still show the branch). */
  readonly byId = new SvelteMap<WorktreeId, Worktree>();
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

  /** The project's worktrees a new chat can start in, oldest first. */
  of(projectId: ProjectId | null): Worktree[] {
    if (!projectId) return [];
    return [...this.byId.values()]
      .filter((w) => w.projectId === projectId && !w.removedAt)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  /** Reads the registry once (the header and New chat's menu ask for it). */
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
  // A new worktree

  /** "New worktree" in New chat's project menu: the dialog opens with a fresh plan (a read). */
  async askCreate(projectId: ProjectId, oncreated: (worktree: Worktree) => void): Promise<void> {
    const prompt: CreatePrompt = { projectId, oncreated, plan: null, base: null, busy: true, error: null };
    this.create = prompt;
    const plan = await this.#plan(projectId);
    if (this.create?.oncreated !== oncreated) return;
    this.create = {
      ...this.create,
      plan: plan.status === 'ok' ? plan.data : null,
      base: baseOf(plan.status === 'ok' ? plan.data : null, null),
      busy: false,
      error: plan.status === 'ok' ? null : plan.error,
    };
  }

  #plan(projectId: ProjectId) {
    return call(() => this.#rt().worktrees.plan(projectId));
  }

  pickBase(base: string): void {
    if (this.create) this.create = { ...this.create, base, error: null };
  }

  /** "Review folder…": the project folder's trust gate; the plan is read again after it. */
  reviewTrust(): void {
    const prompt = this.create;
    if (!prompt) return;
    this.#deps.askTrust(prompt.projectId, 'worktree', () => this.#refreshPlan());
  }

  async #refreshPlan(): Promise<void> {
    const prompt = this.create;
    if (!prompt) return;
    const plan = await this.#plan(prompt.projectId);
    if (this.create?.oncreated !== prompt.oncreated || plan.status !== 'ok') return;
    this.create = { ...this.create, plan: plan.data, base: baseOf(plan.data, this.create.base) };
  }

  canCreate(): boolean {
    const p = this.create;
    return !!p && canCreate(p.plan, p.base, p.busy);
  }

  /**
   * Create (the user's click): git makes the worktree, and New chat picks it. A chat in it asks for
   * the new folder's own trust when it starts, unless it runs exactly what the trusted project does.
   */
  async confirmCreate(): Promise<boolean> {
    const prompt = this.create;
    if (!prompt?.plan || !this.canCreate() || !prompt.base) return false;
    const { projectId, oncreated, plan, base } = prompt;
    this.create = { ...prompt, busy: true, error: null };
    const result = await call(() => this.#rt().worktrees.create(projectId, base, plan.branch));
    if (this.create?.oncreated !== oncreated) return false;
    if (result.status === 'error') {
      // Not trusted (any more), or the name was taken meanwhile: show the fresh plan.
      const fresh =
        needsTrust(result.error) || result.error.code === 'worktreeExists'
          ? await this.#plan(projectId)
          : null;
      this.create = {
        ...this.create,
        plan: fresh?.status === 'ok' ? fresh.data : plan,
        busy: false,
        error: result.error,
      };
      return false;
    }
    const { worktree, warning } = result.data;
    this.byId.set(worktree.id, worktree);
    this.loaded = true;
    this.create = null;
    if (warning) this.#deps.notify('error', this.#deps.t('worktree.created.warning', { message: warning }));
    oncreated(worktree);
    return true;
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
