// Worktree chats: the registry the chat header and
// New chat's branch plate read, the dialog of a new
// worktree and the removal dialog. Reads (the plan, the list, the removal checks) run when the user
// opens a menu or a dialog. Every write is a method a click calls: create (git runs the repository's
// hooks, only after the project's trust, hard constraint 10), remove (after its checks) and Open folder.
// Nothing here fetches, commits or pushes.

import { SvelteMap } from 'svelte/reactivity';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type {
  CommandError,
  ProjectId,
  RemovalCheck,
  Result,
  Worktree,
  WorktreeBranch,
  WorktreeId,
  WorktreePlan,
} from '$lib/runtime/types';
import { needsTrust } from '$lib/sessions/state';
import { canRemove, toggled } from '$lib/worktrees/model';
import type { NoticeKind } from './notices.svelte';
import type { TrustPrompt } from './sessions.svelte';

type Translate = (key: MessageKey, params?: Params) => string;

/** A new worktree, asked for on New chat's branch plate or in Git. */
export interface NewWorktree {
  projectId: ProjectId;
  /** The listed repository; null: the one the project folder is in. */
  repoId: string | null;
  /** The branch or the commit it starts from; null: the plan's default. */
  start: string | null;
  oncreated: (worktree: Worktree) => unknown;
  /**
   * Opens a new chat in it, after `oncreated`, where the user ticks it. Only Git offers it: New chat
   * starts its chat in the worktree anyway.
   */
  chat?: (worktree: Worktree) => unknown;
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
  /** The registry is being read, or why it could not be; null: neither. */
  listState = $state.raw<'loading' | CommandError | null>(null);
  listed: ListedWorktrees | null = null;

  readonly #rt: () => Runtime;
  readonly #deps: WorktreeDeps;
  #loading: Promise<void> | null = null;
  /** Setups that are due before anything opens them (`onSetup`). */
  #setups: { worktreeId: WorktreeId; projectId: ProjectId }[] = [];
  #opensSetup: ((worktreeId: WorktreeId, projectId: ProjectId) => void) | null = null;
  #removed: ((worktree: Worktree) => void) | null = null;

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
    this.listState = 'loading';
    const result = await call(() => this.#rt().worktrees.list(null));
    if (result.status !== 'ok') {
      this.listState = result.error;
      return;
    }
    this.listState = null;
    this.byId.clear();
    for (const w of result.data) this.byId.set(w.id, w);
    this.loaded = true;
  }

  // -------------------------------------------------------------------------------------
  // A new worktree

  /**
   * Opens the dialog with a fresh plan (its name is new per plan): "New worktree" on New chat's
   * branch plate, and Git's.
   */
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
   * Create (the user's click): git makes the worktree, and what asked for it goes on (New chat picks
   * it), then a new chat opens in it where the user ticked that. A chat in it asks for the new folder's
   * own trust when it starts, unless it runs exactly what the trusted project does.
   */
  async confirmCreate(branch: WorktreeBranch, base: string, then: { chat?: boolean } = {}): Promise<boolean> {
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
    if (then.chat) await request.chat?.(worktree);
    return true;
  }

  cancelCreate(): void {
    this.create = null;
  }

  // -------------------------------------------------------------------------------------
  // The setup of a new worktree

  /**
   * The first chat of a worktree started and its project has a command for new worktrees: what opens
   * it (the terminal panel, `onSetup`) is told, now or once it is there. The command is the core's.
   */
  setupDue(worktreeId: WorktreeId, projectId: ProjectId): void {
    if (this.#opensSetup) this.#opensSetup(worktreeId, projectId);
    else this.#setups.push({ worktreeId, projectId });
  }

  /**
   * What follows the removal of a worktree Monolith made (Git's views read the project's checkouts
   * again); one Monolith did not make goes through Git, which follows it itself.
   */
  onRemoved(follow: (worktree: Worktree) => void): void {
    this.#removed = follow;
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
    const id = 'worktreeId' in target ? target.worktreeId : null;
    const known = this.get(id);
    await this.reload();
    const made = known ?? this.get(id);
    if (made) this.#removed?.(made);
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
}
