// The Git view's state (W4-04; docs/design/ide-layout.md §6): each project's repositories
// with their status, kept fresh while a Git view shows, and the click-only writes with
// their hooks dialog.
//
// - **Freshness without bursts.** While a view shows, the project's roots are watched
//   (W3-06a). Changes refresh the listed repositories' status 300 ms after the last batch,
//   and at least every 2 s while batches keep coming, one status read per repository at a
//   time: an agent editing 200 files costs a few reads, not 200.
// - **Writes only on clicks** (hard constraint 4). A write first asks which of its hooks
//   are present (`gitHooks`). With none it runs at once; otherwise a dialog names them, and
//   the write runs on the dialog's button with exactly those names. Hooks run only after
//   the folder's Monolith trust (hard constraint 10), which the dialog can open for review.
// - Never fetch, pull or push (hard constraint 12): no command for them exists.

import { Channel } from '@tauri-apps/api/core';
import type { FsChangeBatch, ProjectId, RootRefusal, WorktreeId } from '$lib/ipc/bindings';
import {
  gitApi,
  type GitApi,
  type GitError,
  type GitWrite,
  type Repo,
  type RepoList,
  type RepoStatus,
} from './api';

/** Quiet time after the last change batch before the status reads. */
export const SETTLE_MS = 300;
/** The longest a refresh waits while batches keep coming. */
export const MAX_WAIT_MS = 2000;

export interface HookPrompt {
  repo: Repo;
  projectId: ProjectId;
  write: GitWrite;
  hooks: { name: string; path: string }[];
  trusted: boolean;
  trustScope: 'project' | 'worktree' | 'outside';
  worktreeId: WorktreeId | null;
  /** What the write does, for the dialog's sentence. */
  action: string;
  run: (hooks: string[]) => Promise<boolean>;
  done: (ok: boolean) => void;
  busy: boolean;
}

/** What a repository's tab should show when it opens (a change picked in the panel). */
export type GitFocus =
  | {
      kind: 'change';
      group: 'conflict' | 'staged' | 'unstaged';
      path: string;
      from: string | null;
      untracked: boolean;
    }
  | { kind: 'commit'; id: string };

export interface GitDeps {
  api: GitApi;
  /** Opens the folder's trust review; `resume` runs after "Trust this folder". */
  askTrust: (projectId: ProjectId, worktreeId: WorktreeId | null, resume: () => Promise<unknown>) => void;
  /** A watch channel, or null without a core (tests, the dev mocks). */
  channel: () => Channel<FsChangeBatch> | null;
}

interface ProjectState {
  list: RepoList | null;
  loading: boolean;
  error: GitError | null;
  /** Bumped when refs or HEAD may have moved (a write, a `.git` change): logs re-read. */
  revision: number;
}

interface Watching {
  views: number;
  watches: number[];
  stop: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  firstAt: number | null;
  git: boolean;
  running: boolean;
  again: boolean;
}

const errorOf = (e: unknown): GitError => ({
  kind: 'platform',
  code: null,
  message: e instanceof Error ? e.message : String(e),
});

function defaultChannel(): Channel<FsChangeBatch> | null {
  try {
    return new Channel<FsChangeBatch>();
  } catch {
    return null;
  }
}

export class GitStore {
  projects = $state<Record<string, ProjectState>>({});
  /** The hooks dialog, while open. */
  prompt = $state<HookPrompt | null>(null);
  /** Repositories with a write in flight. */
  busy = $state<Record<string, boolean>>({});
  /** The last refused or failed write per repository (shown inline, with Retry for gitBusy). */
  failures = $state<Record<string, { error: GitError; retry: (() => Promise<unknown>) | null } | null>>({});
  /** A change or commit a repository tab is asked to show (it takes it once). */
  focus = $state<Record<string, GitFocus | null>>({});
  /** Status reads made (the burst test counts them). */
  statusReads = 0;
  #deps: GitDeps;
  // Bookkeeping, never rendered: plain maps on purpose.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  #watching = new Map<string, Watching>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  #loads = new Map<string, Promise<void>>();

  constructor(deps: Partial<GitDeps> = {}) {
    this.#deps = {
      api: deps.api ?? gitApi,
      askTrust: deps.askTrust ?? (() => {}),
      channel: deps.channel ?? defaultChannel,
    };
  }

  #project(id: string): ProjectState {
    let p = this.projects[id];
    if (!p) {
      this.projects[id] = { list: null, loading: false, error: null, revision: 0 };
      p = this.projects[id] as ProjectState;
    }
    return p;
  }

  list(projectId: string | null | undefined): RepoList | null {
    return projectId ? (this.projects[projectId]?.list ?? null) : null;
  }

  state(projectId: string): ProjectState | undefined {
    return this.projects[projectId];
  }

  revision(projectId: string): number {
    return this.projects[projectId]?.revision ?? 0;
  }

  /** The project's repositories, listed once (reading them again is `refresh`). */
  ensure(projectId: string): Promise<void> {
    const p = this.projects[projectId];
    if (p?.list || p?.error) return Promise.resolve();
    return this.#loads.get(projectId) ?? this.refresh(projectId);
  }

  /**
   * True while the project's folder holds a repository, or the workspace guard refuses it or a
   * repository in it (the panel lists Git only then, to show it or say why not). The first
   * ask starts the listing.
   */
  hasRepos(projectId: string | null | undefined): boolean {
    if (!projectId) return false;
    const p = this.projects[projectId];
    if (!p) {
      queueMicrotask(() => void this.ensure(projectId));
      return false;
    }
    return !!p.list && (p.list.repos.length > 0 || !!p.list.refused || p.list.refusedRepos.length > 0);
  }

  /**
   * Why the repository at `path` is not listed: the workspace guard refuses the project's
   * folder (`repository` false) or that repository.
   */
  refusal(projectId: string, path: string): { reason: RootRefusal; repository: boolean } | null {
    const list = this.list(projectId);
    if (list?.refused) return { reason: list.refused, repository: false };
    const key = path.toLowerCase();
    const entry = list?.refusedRepos.find((r) => r.path.toLowerCase() === key);
    return entry ? { reason: entry.reason, repository: true } : null;
  }

  /** A command's refusal that says the list is out of date: it is read again. */
  staleOn(projectId: string, code: string | null | undefined): void {
    if (code === 'repoUnknown' || code === 'repoRefused') void this.refresh(projectId);
  }

  /** Changed files across the project's repositories (the panel tab's count). */
  changeCount(projectId: string | null | undefined): number {
    return (this.list(projectId)?.repos ?? []).reduce((n, r) => n + (r.status?.total ?? 0), 0);
  }

  /** Lists the project's repositories again (the folder walk and every status). */
  refresh(projectId: string): Promise<void> {
    const running = this.#loads.get(projectId);
    if (running) return running;
    const p = this.#project(projectId);
    p.loading = true;
    const load = (async () => {
      try {
        const r = await this.#deps.api.gitRepos(projectId);
        const now = this.#project(projectId);
        if (r.status === 'ok') {
          now.list = r.data;
          now.error = null;
        } else {
          now.error = r.error;
        }
        now.revision++;
      } catch (e) {
        this.#project(projectId).error = errorOf(e);
      } finally {
        this.#project(projectId).loading = false;
        this.#loads.delete(projectId);
      }
    })();
    this.#loads.set(projectId, load);
    return load;
  }

  /** Finds a listed repository by id, or by folder within a project. */
  repo(projectId: string, idOrPath: string): Repo | null {
    const repos = this.list(projectId)?.repos ?? [];
    const key = idOrPath.toLowerCase();
    return repos.find((r) => r.id === idOrPath || r.path.toLowerCase() === key) ?? null;
  }

  #setStatus(projectId: string, repoId: string, status: RepoStatus): void {
    const repo = this.list(projectId)?.repos.find((r) => r.id === repoId);
    if (!repo) return;
    const moved = repo.status?.head !== status.head || repo.status?.branch !== status.branch;
    repo.status = status;
    repo.error = null;
    repo.errorDetail = null;
    if (moved) this.#project(projectId).revision++;
  }

  /** Reads one repository's status again. */
  async refreshStatus(projectId: string, repoId: string): Promise<void> {
    this.statusReads++;
    try {
      const r = await this.#deps.api.gitStatus(repoId);
      if (r.status === 'ok') this.#setStatus(projectId, repoId, r.data);
      else this.staleOn(projectId, r.error.code);
    } catch {
      // The next change or the refresh button reads it again.
    }
  }

  /** Every listed repository's status, one after another. */
  async refreshStatuses(projectId: string): Promise<void> {
    for (const r of this.list(projectId)?.repos ?? []) await this.refreshStatus(projectId, r.id);
  }

  /**
   * A view of the project shows: its roots are watched until every view is gone. Returns
   * the view's release.
   */
  attach(projectId: string): () => void {
    let w = this.#watching.get(projectId);
    if (!w) {
      w = {
        views: 0,
        watches: [],
        stop: false,
        timer: null,
        firstAt: null,
        git: false,
        running: false,
        again: false,
      };
      this.#watching.set(projectId, w);
      void this.#watch(projectId, w);
    }
    w.views++;
    let released = false;
    return () => {
      if (released || !w) return;
      released = true;
      w.views--;
      if (w.views > 0) return;
      w.stop = true;
      if (w.timer) clearTimeout(w.timer);
      for (const id of w.watches) void this.#deps.api.wsUnwatch(id);
      this.#watching.delete(projectId);
    };
  }

  async #watch(projectId: string, w: Watching): Promise<void> {
    let roots;
    try {
      roots = await this.#deps.api.wsRoots({ kind: 'project', id: projectId });
    } catch {
      return;
    }
    if (roots.status !== 'ok') return;
    for (const root of roots.data) {
      if (w.stop || root.isFile) continue;
      const channel = this.#deps.channel();
      if (!channel) return;
      channel.onmessage = (batch) => this.changed(projectId, batch.git);
      try {
        const r = await this.#deps.api.wsWatch(root.id, channel);
        if (r.status !== 'ok') continue;
        if (w.stop) void this.#deps.api.wsUnwatch(r.data);
        else w.watches.push(r.data);
      } catch {
        // Not watched: the refresh button still works.
      }
    }
  }

  /** A change batch arrived for the project: schedule one refresh (see the module notes). */
  changed(projectId: string, git: boolean, now = Date.now()): void {
    const w = this.#watching.get(projectId);
    if (!w || w.stop) return;
    w.git ||= git;
    w.firstAt ??= now;
    if (w.timer) clearTimeout(w.timer);
    const wait = Math.max(0, Math.min(SETTLE_MS, MAX_WAIT_MS - (now - w.firstAt)));
    w.timer = setTimeout(() => void this.#flush(projectId, w), wait);
  }

  async #flush(projectId: string, w: Watching): Promise<void> {
    w.timer = null;
    w.firstAt = null;
    if (w.running) {
      w.again = true;
      return;
    }
    w.running = true;
    const git = w.git;
    w.git = false;
    try {
      await this.refreshStatuses(projectId);
      if (git) this.#project(projectId).revision++;
    } finally {
      w.running = false;
    }
    if (w.again && !w.stop) {
      w.again = false;
      await this.#flush(projectId, w);
    }
  }

  /**
   * Runs a write on the user's click: at once when none of its hooks are present, else
   * after the hooks dialog's button. Resolves true when the write ran and succeeded.
   */
  async write(
    projectId: string,
    repo: Repo,
    write: GitWrite,
    action: string,
    call: (
      hooks: string[],
    ) => Promise<{ status: 'ok'; data: unknown } | { status: 'error'; error: GitError }>,
    statusOf: (data: unknown) => RepoStatus | null,
  ): Promise<boolean> {
    if (this.busy[repo.id]) return false;
    this.failures[repo.id] = null;
    const run = async (hooks: string[]): Promise<boolean> => {
      this.busy[repo.id] = true;
      try {
        const r = await call(hooks);
        if (r.status === 'ok') {
          const status = statusOf(r.data);
          if (status) this.#setStatus(projectId, repo.id, status);
          this.#project(projectId).revision++;
          return true;
        }
        const retry =
          r.error.code === 'gitBusy'
            ? () => this.write(projectId, repo, write, action, call, statusOf)
            : null;
        this.failures[repo.id] = { error: r.error, retry };
        this.staleOn(projectId, r.error.code);
        return false;
      } catch (e) {
        this.failures[repo.id] = { error: errorOf(e), retry: null };
        return false;
      } finally {
        this.busy[repo.id] = false;
      }
    };
    let plan;
    try {
      plan = await this.#deps.api.gitHooks(repo.id);
    } catch (e) {
      this.failures[repo.id] = { error: errorOf(e), retry: null };
      return false;
    }
    if (plan.status !== 'ok') {
      this.failures[repo.id] = { error: plan.error, retry: null };
      return false;
    }
    const hooks = plan.data.writes.find((w) => w.write === write)?.hooks ?? [];
    if (hooks.length === 0) return run([]);
    return new Promise<boolean>((resolve) => {
      this.prompt = {
        repo,
        projectId: projectId as ProjectId,
        write,
        hooks,
        trusted: plan.data.trusted,
        trustScope: plan.data.trustScope,
        worktreeId: plan.data.worktreeId,
        action,
        run,
        done: resolve,
        busy: false,
      };
    });
  }

  /** The hooks dialog's button: the write runs with the hooks it named. */
  async confirmPrompt(): Promise<void> {
    const p = this.prompt;
    if (!p || p.busy || !p.trusted) return;
    p.busy = true;
    const ok = await p.run(p.hooks.map((h) => h.name));
    if (this.prompt === p) this.prompt = null;
    p.done(ok);
  }

  cancelPrompt(): void {
    const p = this.prompt;
    this.prompt = null;
    p?.done(false);
  }

  /** "Review folder…" in the hooks dialog: the trust review; the dialog reads the plan again after. */
  reviewTrust(): void {
    const p = this.prompt;
    if (!p) return;
    this.#deps.askTrust(p.projectId, p.trustScope === 'worktree' ? p.worktreeId : null, async () => {
      const plan = await this.#deps.api.gitHooks(p.repo.id);
      if (plan.status === 'ok' && this.prompt === p) {
        p.trusted = plan.data.trusted;
        p.hooks = plan.data.writes.find((w) => w.write === p.write)?.hooks ?? [];
      }
    });
  }

  // ---- The writes ----

  stage(projectId: string, repo: Repo, paths: string[]): Promise<boolean> {
    return this.write(
      projectId,
      repo,
      'stage',
      'stage',
      (hooks) => this.#deps.api.gitStage(repo.id, paths, hooks),
      (d) => d as RepoStatus,
    );
  }

  unstage(projectId: string, repo: Repo, paths: string[]): Promise<boolean> {
    return this.write(
      projectId,
      repo,
      'unstage',
      'unstage',
      (hooks) => this.#deps.api.gitUnstage(repo.id, paths, hooks),
      (d) => d as RepoStatus,
    );
  }

  commit(projectId: string, repo: Repo, message: string, amend: boolean): Promise<boolean> {
    return this.write(
      projectId,
      repo,
      amend ? 'amend' : 'commit',
      amend ? 'amend' : 'commit',
      (hooks) => this.#deps.api.gitCommit(repo.id, message, amend, hooks),
      (d) => (d as { status: RepoStatus }).status,
    );
  }

  switchTo(projectId: string, repo: Repo, branch: string): Promise<boolean> {
    return this.write(
      projectId,
      repo,
      'switch',
      'switch',
      (hooks) => this.#deps.api.gitSwitch(repo.id, branch, hooks),
      (d) => d as RepoStatus,
    );
  }

  createBranch(
    projectId: string,
    repo: Repo,
    name: string,
    start: string,
    andSwitch: boolean,
  ): Promise<boolean> {
    return this.write(
      projectId,
      repo,
      'branchCreate',
      'branchCreate',
      (hooks) => this.#deps.api.gitBranchCreate(repo.id, name, start, andSwitch, hooks),
      (d) => d as RepoStatus,
    );
  }
}
