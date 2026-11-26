// The Git view's state (W4-04; docs/design/ide-layout.md §6): each project's repositories
// with their status, kept fresh while a Git view shows, and the click-only writes with
// their hooks dialog.
//
// - **Freshness without bursts.** While a view shows, the project's repositories are watched;
//   the core reports a checkout after a pause in its changes (300 ms, 2 s at most). Each report
//   costs one status read, and while one runs the next ones wait as one.
// - **Writes only on clicks** (hard constraint 4). A write first asks which of its hooks
//   are present (`gitHooks`). With none it runs at once; otherwise a dialog names them, and
//   the write runs on the dialog's button with exactly those names. Hooks run only after
//   the folder's Monolith trust (hard constraint 10), which the dialog can open for review.

import type { ProjectId, RootRefusal, WorktreeId } from '$lib/ipc/bindings';
import {
  gitApi,
  gitChannel,
  type GitApi,
  type GitError,
  type GitEvent,
  type GitWrite,
  type RepoChange,
  type RepoDetail,
  type RepoList as Listed,
} from './api';
import {
  CONFLICT_CODES,
  listOf,
  listRepos,
  statusOf,
  type Repo,
  type RepoList,
  type RepoStatus,
} from './compat';
import { within } from './model';

/** What may have moved a commit or a ref: the log is read again. */
const MOVES_REFS: readonly RepoChange[] = ['head', 'refs', 'stash', 'fetch'];

export interface HookPrompt {
  repo: Repo;
  projectId: ProjectId;
  write: GitWrite;
  hooks: { name: string; path: string; sha: string }[];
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
  /** A channel for what a watch sends. */
  channel: () => ReturnType<typeof gitChannel<GitEvent>>;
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
  watch: number | null;
  stop: boolean;
}

const errorOf = (e: unknown): GitError => ({
  kind: 'platform',
  code: null,
  message: e instanceof Error ? e.message : String(e),
});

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
  /** Status reads running, and whether one more was asked for meanwhile. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  #reading = new Map<string, { again: boolean }>();

  constructor(deps: Partial<GitDeps> = {}) {
    this.#deps = {
      api: deps.api ?? gitApi,
      askTrust: deps.askTrust ?? (() => {}),
      channel: deps.channel ?? gitChannel<GitEvent>,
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

  /**
   * Git marks the file at `path` (absolute) as in conflict, in the deepest of the project's listed
   * repositories that holds it (a file tab's Diff chip reads Merge then).
   */
  conflicted(projectId: string | null | undefined, path: string): boolean {
    const holder = (this.list(projectId)?.repos ?? [])
      .filter((r) => within(path, r.path))
      .reduce<Repo | null>(
        (deepest, r) => (deepest && deepest.path.length >= r.path.length ? deepest : r),
        null,
      );
    const status = holder?.status;
    if (!holder || !status || status.conflicted === 0) return false;
    const rel = path
      .slice(holder.path.replace(/[\\/]+$/u, '').length + 1)
      .replaceAll('\\', '/')
      .toLowerCase();
    return status.files.some((f) => CONFLICT_CODES.has(f.code) && f.path.toLowerCase() === rel);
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
        const r = await listRepos(this.#deps.api, projectId, this.#deps.channel);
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

  /** Reads one repository's status again; while a read runs, at most one more waits. */
  async refreshStatus(projectId: string, repoId: string): Promise<void> {
    const running = this.#reading.get(repoId);
    if (running) {
      running.again = true;
      return;
    }
    const read = { again: true };
    this.#reading.set(repoId, read);
    try {
      while (read.again) {
        read.again = false;
        this.statusReads++;
        const r = await this.#deps.api.gitRepo(repoId, 'files');
        if (r.status === 'ok') this.#setStatus(projectId, repoId, statusOf(r.data));
        else this.staleOn(projectId, r.error.code);
      }
    } catch {
      // The next change or the refresh button reads it again.
    } finally {
      this.#reading.delete(repoId);
    }
  }

  /**
   * A view of the project shows: its repositories are watched until every view is gone.
   * Returns the view's release.
   */
  attach(projectId: string): () => void {
    let w = this.#watching.get(projectId);
    if (!w) {
      w = { views: 0, watch: null, stop: false };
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
      if (w.watch !== null) void this.#deps.api.gitUnwatch(w.watch);
      this.#watching.delete(projectId);
    };
  }

  async #watch(projectId: string, w: Watching): Promise<void> {
    const channel = this.#deps.channel();
    channel.onmessage = (event) => {
      if (!w.stop) this.heard(projectId, event);
    };
    try {
      const r = await this.#deps.api.gitWatch(projectId, channel);
      if (r.status !== 'ok') return;
      if (w.stop) void this.#deps.api.gitUnwatch(r.data);
      else w.watch = r.data;
    } catch {
      // Not watched: the refresh button still works.
    }
  }

  /** What a watch of the project sent. */
  heard(projectId: string, event: GitEvent): void {
    if (event.kind === 'repos') {
      // A refresh that runs takes its own.
      if (!event.list.scanning && !this.#loads.has(projectId))
        void this.#take(projectId, event.list as Listed);
    } else if (event.kind === 'changed') {
      if (event.what.some((c) => MOVES_REFS.includes(c))) this.#project(projectId).revision++;
      void this.refreshStatus(projectId, event.repo);
    }
  }

  /**
   * "Create repository" (the user's click, git.md 2.3): `git init` in the project's own folder, then
   * its repositories as they are now. The error when it was refused.
   */
  async createRepository(projectId: string): Promise<GitError | null> {
    try {
      const r = await this.#deps.api.gitInit(projectId as ProjectId);
      if (r.status !== 'ok') return r.error;
      await this.#take(projectId, r.data);
      return null;
    } catch (e) {
      return errorOf(e);
    }
  }

  /** A look through the folder that nobody asked for here: a repository came or went. */
  async #take(projectId: string, listed: Listed): Promise<void> {
    try {
      const list = await listOf(this.#deps.api, listed);
      const p = this.#project(projectId);
      p.list = list;
      p.error = null;
      p.revision++;
    } catch {
      // The refresh button reads it again.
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

  /** The hooks dialog's button: the write runs with the hooks it showed, by what each holds. */
  async confirmPrompt(): Promise<void> {
    const p = this.prompt;
    if (!p || p.busy || !p.trusted) return;
    p.busy = true;
    const ok = await p.run(p.hooks.map((h) => h.sha));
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
      (d) => statusOf(d as RepoDetail),
    );
  }

  unstage(projectId: string, repo: Repo, paths: string[]): Promise<boolean> {
    return this.write(
      projectId,
      repo,
      'unstage',
      'unstage',
      (hooks) => this.#deps.api.gitUnstage(repo.id, paths, hooks),
      (d) => statusOf(d as RepoDetail),
    );
  }

  commit(projectId: string, repo: Repo, message: string, amend: boolean): Promise<boolean> {
    return this.write(
      projectId,
      repo,
      amend ? 'amend' : 'commit',
      amend ? 'amend' : 'commit',
      (hooks) => this.#deps.api.gitCommit(repo.id, message, amend, hooks),
      (d) => statusOf((d as { detail: RepoDetail }).detail),
    );
  }

  switchTo(projectId: string, repo: Repo, branch: string): Promise<boolean> {
    return this.write(
      projectId,
      repo,
      'switch',
      'switch',
      (hooks) => this.#deps.api.gitSwitch(repo.id, branch, hooks),
      (d) => statusOf(d as RepoDetail),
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
      (d) => statusOf(d as RepoDetail),
    );
  }
}
