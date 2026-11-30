// The repositories of the app's projects: each project's list
// and its folder's state, which repository the Changes panel and the Git tab show, and the watch that
// keeps what shows fresh. What was known stays on screen while it is read again; a failure is said in
// place and every look tries again.

import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { gitProfiles } from '$lib/git-profiles';
import type { SessionListItem } from '$lib/ipc/client';
import type { TabTarget } from '$lib/layout/strip';
import {
  gitApi,
  gitChannel,
  type ChangeEntry,
  type DiffSource,
  type FolderState,
  type GitApi,
  type GitError,
  type GitEvent,
  type GitResult,
  type RepoBrief,
  type RepoList,
  type RepoView,
  type WorktreeRef,
} from './api';
import { errorOf } from './errors';
import {
  folderAt,
  letterAt,
  marksOf,
  pathKey,
  seemsInHead,
  type FolderMark,
  type Marks,
  type TreeLetter,
} from './marks';
import type { GitOps } from './ops.svelte';
import { RepoState, type LookWhere } from './repo.svelte';
import type { GitStorage } from './storage';

/** Repositories whose brief state is read at once. */
const AT_ONCE = 4;

const NO_FILES: readonly ChangeEntry[] = [];

/**
 * The chat whose checkout the panel shows: a chat, or the one New chat would start (in the worktree
 * its draft picked). Only its id, project and worktree count.
 */
export interface PanelChat {
  readonly session: Pick<SessionListItem['session'], 'id' | 'projectId' | 'worktreeId'>;
}

export interface GitProject {
  /** Null until the first answer. */
  readonly folder: FolderState | null;
  readonly repos: readonly RepoView[];
  /** The folder is being looked through. */
  readonly scanning: boolean;
  readonly partial: boolean;
  readonly error: GitError | null;
  /** The key of the repository the user picked. */
  readonly picked: string | null;
  /** The checkout the Git tab shows besides the pick: a worktree. */
  readonly inTab: string | null;
  /** The chat whose worktree the panel would show, and the repository picked instead. */
  readonly instead: { readonly chat: string; readonly repo: string } | null;
  /** What showed and is not listed any more. */
  readonly gone: RepoView | null;
  /** A click on the folder is under way: creating a repository, trusting it. */
  readonly busy: 'create' | 'trust' | null;
}

const UNKNOWN: GitProject = {
  folder: null,
  repos: [],
  scanning: false,
  partial: false,
  error: null,
  picked: null,
  inTab: null,
  instead: null,
  gone: null,
  busy: null,
};

/** What is kept of a project and never shown. */
interface Book {
  views: number;
  /** Trees of files that show its marks. */
  trees: number;
  /** What the trees hold of each listed checkout. */
  readonly treeLooks: Map<string, () => void>;
  watch: { id: number | null; ended: boolean } | null;
  /** The watch does not hear the folder: repositories that come and go are not heard of. */
  folderLost: boolean;
  loading: Promise<void> | null;
  /** Who waits for the end of the look through the folder. */
  readonly waiting: (() => void)[];
}

/**
 * Which diff a file's tab shows: against the last commit unless a row said else; `past`: what a
 * commit, a run of them or a stash did to it.
 */
export type DiffSourceKind = 'head' | 'unstaged' | 'staged' | 'untracked' | 'conflict' | 'past';

export interface TabSource {
  readonly kind: DiffSourceKind;
  /** Where a renamed file came from. */
  readonly from: string | null;
  /** The diff of a commit, a run of them or a stash, for `past`. */
  readonly past?: DiffSource;
}

export const HEAD_SOURCE: TabSource = { kind: 'head', from: null };

/** The repository of a file in any root, or why there is none. */
export type Located =
  | { readonly kind: 'found'; readonly repo: RepoState; readonly path: string }
  | { readonly kind: 'state'; readonly folder: FolderState }
  /** The file's root is not there any more. */
  | { readonly kind: 'gone' }
  | { readonly kind: 'failed'; readonly error: GitError };

/** The marks of a project's tree, made again when a listed checkout's files change. */
class ProjectMarks {
  readonly #read: () => Marks;
  readonly marks = $derived.by(() => this.#read());

  constructor(read: () => Marks) {
    this.#read = read;
  }
}

/** A new worktree, as New chat and the refs ask for it. */
export interface WorktreeRequest {
  readonly projectId: string;
  readonly repoId?: string;
  /** The branch or the commit it starts from. */
  readonly start?: string;
  readonly oncreated?: (worktree: WorktreeRef) => void;
  /** New chat asks: it starts its chat in the worktree itself, so the dialog offers none. */
  readonly forChat?: boolean;
}

export interface ProjectsDeps {
  api: GitApi;
  channel: () => ReturnType<typeof gitChannel<GitEvent>>;
  ops: GitOps;
  storage: GitStorage;
  now: () => number;
  /** Opens the dialog of a new worktree, and the one that removes a worktree. */
  askWorktree: (request: WorktreeRequest) => void;
  askRemoval: (target: { worktreeId: string } | { repoId: string; path: string }) => void;
  /** Opens Publish of a repository: Add a remote on New repository, the push ticked. */
  askPublish: (repo: RepoState) => void;
  /** The root that holds a tab's file. */
  rootOf: (target: TabTarget) => Promise<{ id: string } | null>;
}

export class GitProjects {
  /** What is shown of each project; one that is not here is not known yet. */
  readonly #projects = new SvelteMap<string, GitProject>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- never rendered
  readonly #books = new Map<string, Book>();
  readonly #repos = new SvelteMap<string, RepoState>();
  /** Checkouts of files outside every project's list (a folder added to a chat). */
  readonly #located = new SvelteMap<string, RepoState>();
  readonly #sources = new SvelteMap<string, TabSource>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- what it holds is reactive itself
  readonly #marks = new Map<string, ProjectMarks>();
  readonly #deps: ProjectsDeps;

  constructor(deps: Pick<ProjectsDeps, 'ops' | 'storage'> & Partial<ProjectsDeps>) {
    this.#deps = {
      api: deps.api ?? gitApi,
      channel: deps.channel ?? gitChannel<GitEvent>,
      ops: deps.ops,
      storage: deps.storage,
      now: deps.now ?? Date.now,
      askWorktree: deps.askWorktree ?? (() => {}),
      askRemoval: deps.askRemoval ?? (() => {}),
      askPublish: deps.askPublish ?? (() => {}),
      rootOf: deps.rootOf ?? (async () => null),
    };
  }

  project(id: string): GitProject {
    return this.#projects.get(id) ?? { ...UNKNOWN, picked: this.#deps.storage.picked(id) };
  }

  #patch(id: string, patch: Partial<GitProject>): void {
    untrack(() => this.#projects.set(id, { ...this.project(id), ...patch }));
  }

  #book(id: string): Book {
    let book = this.#books.get(id);
    if (!book) {
      book = {
        views: 0,
        trees: 0,
        // Bookkeeping, never rendered.
        // eslint-disable-next-line svelte/prefer-svelte-reactivity
        treeLooks: new Map(),
        watch: null,
        folderLost: false,
        loading: null,
        waiting: [],
      };
      this.#books.set(id, book);
    }
    return book;
  }

  // ---- The list ----

  /** The list, read when there is none, or again after an error. */
  async ensure(id: string): Promise<void> {
    const p = this.project(id);
    if (p.folder !== null && p.error === null && !p.scanning) return;
    const release = this.attach(id);
    try {
      await this.#looked(id);
    } finally {
      release();
    }
  }

  async #looked(id: string): Promise<void> {
    const book = this.#book(id);
    await book.loading;
    if (this.project(id).scanning) await new Promise<void>((resolve) => book.waiting.push(resolve));
  }

  /** Reads the list again after it could not be read. */
  retry(id: string): Promise<void> {
    return this.rescan(id);
  }

  /** Looks through the folder again. */
  rescan(id: string): Promise<void> {
    for (const r of this.project(id).repos) this.#repos.get(r.id)?.missed();
    return this.#list(id, true);
  }

  #list(id: string, rescan: boolean): Promise<void> {
    const book = this.#book(id);
    const load = this.#readList(id, rescan).finally(() => {
      if (book.loading === load) book.loading = null;
    });
    book.loading = load;
    return load;
  }

  async #readList(id: string, rescan: boolean): Promise<void> {
    if (this.project(id).folder === null) this.#patch(id, { scanning: true });
    let r: GitResult<RepoList>;
    try {
      r = await this.#deps.api.gitRepos(id, rescan);
    } catch (e) {
      r = { status: 'error', error: errorOf(e) };
    }
    if (r.status === 'ok') this.#take(id, r.data);
    else {
      this.#patch(id, { error: r.error, scanning: false });
      this.#ended(id);
    }
  }

  #ended(id: string): void {
    for (const done of this.#book(id).waiting.splice(0)) done();
  }

  #take(id: string, list: RepoList): void {
    const before = this.project(id);
    const shown = this.#book(id).views > 0 ? this.#default(before) : null;
    for (const view of list.repos) if (view.problem === null) this.#state(view).relist(view);
    const next = { ...before, folder: list.folder, repos: list.repos, partial: list.partial };
    this.#patch(id, {
      ...next,
      error: null,
      scanning: list.scanning,
      ...this.#gone(next, shown?.problem === null ? shown : null, list),
    });
    this.#drop();
    this.#followTrees(id);
    if (!list.scanning) this.#ended(id);
  }

  /** A repository that showed and went is said to be gone until another one is picked. */
  #gone(p: GitProject, shown: RepoView | null, list: RepoList): Partial<GitProject> {
    const listed = (v: RepoView) => list.repos.some((r) => r.key === v.key);
    const gone = p.gone && listed(p.gone) ? null : p.gone;
    if (!shown || list.scanning || listed(shown)) return { gone };
    const others = list.repos.some((r) => r.kind !== 'worktree');
    return { inTab: null, gone: others ? { ...shown, problem: { kind: 'missing' } } : null };
  }

  /** The states of checkouts nobody lists any more. */
  #drop(): void {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- gone with the call
    const listed = new Set<string>();
    for (const p of this.#projects.values()) {
      for (const r of p.repos) listed.add(r.id);
      if (p.inTab !== null) listed.add(p.inTab);
    }
    for (const [id, repo] of this.#repos) {
      if (listed.has(id)) continue;
      repo.stop();
      this.#repos.delete(id);
    }
  }

  // ---- Which repository shows ----

  /** The repositories a menu lists: the folder's own, those with something to do, the rest, the unreadable. */
  repositories(id: string): RepoView[] {
    const p = this.project(id);
    const rank = (v: RepoView): number => {
      if (v.problem || this.signIn(v)) return 3;
      if (v.kind === 'root' && v.rel === '') return 0;
      return this.todo(v) ? 1 : 2;
    };
    const byRel = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
    return p.repos
      .filter((v) => v.kind !== 'worktree')
      .map((view) => ({ view, rank: rank(view) }))
      .sort((a, b) => a.rank - b.rank || byRel(a.view.rel, b.view.rel))
      .map(({ view }) => view);
  }

  /**
   * The host the repository's profile has to sign in to: as the Git profiles know it (they read a
   * repository again when the core says its identity changed).
   */
  signIn(view: RepoView): string | null {
    const repo = this.repo(view.id);
    const identity = repo ? gitProfiles.identityOf(repo) : view.identity;
    return identity?.signIn?.hostName ?? null;
  }

  /** Something to commit, push or pull. */
  todo(view: RepoView): boolean {
    const repo = this.repo(view.id);
    if (repo?.detail) return repo.todo;
    const b = view.brief;
    return b !== null && (b.changed || b.conflicts || b.ahead > 0 || b.behind > 0);
  }

  /** What a row is called: the folder's name, or its path where two have the same. */
  nameOf(id: string, view: RepoView): string {
    const twin = this.project(id).repos.some(
      (r) => r.id !== view.id && r.kind !== 'worktree' && r.name === view.name,
    );
    return twin && view.kind !== 'worktree' && view.rel !== '' ? view.rel : view.name;
  }

  /** The repository that was picked, else the project's own. */
  #default(p: GitProject): RepoView | null {
    const picked = p.picked === null ? undefined : p.repos.find((r) => r.key === p.picked);
    if (picked) return picked;
    const plain = p.repos.filter((r) => r.kind !== 'worktree');
    return plain.find((r) => r.kind === 'root') ?? plain.find((r) => r.problem === null) ?? plain[0] ?? null;
  }

  /** The worktree of the panel's chat, when it runs in one. */
  worktreeOf(id: string, chat: PanelChat | null | undefined): RepoView | null {
    const worktree = chat?.session.projectId === id ? chat.session.worktreeId : null;
    if (!worktree) return null;
    return this.project(id).repos.find((r) => r.worktree?.worktreeId === worktree) ?? null;
  }

  /**
   * The project's folder is no work tree (outside any repository, or holding only nested ones) and
   * the panel's chat runs in none of its worktrees: the Changes panel has nothing to be about. Not
   * while the folder is still looked through: its own repository may be found yet.
   */
  outside(id: string, chat: PanelChat | null | undefined): boolean {
    const p = this.project(id);
    return p.folder?.state === 'none' && !p.scanning && this.worktreeOf(id, chat) === null;
  }

  /** The checkout a view shows, also one that cannot be opened; null: there is none. */
  view(id: string, where: 'tab' | 'panel', chat?: PanelChat | null): RepoView | null {
    const p = this.project(id);
    if (where === 'tab' && p.inTab !== null) {
      const view = p.repos.find((r) => r.id === p.inTab) ?? this.repo(p.inTab)?.view;
      if (view) return view;
    }
    if (where === 'panel') {
      const worktree = this.worktreeOf(id, chat);
      const instead = p.instead?.chat === chat?.session.id ? p.instead : null;
      const other = instead && p.repos.find((r) => r.id === instead.repo);
      if (other) return other;
      if (worktree) return worktree;
    }
    return p.gone ?? this.#default(p);
  }

  /** The state of the checkout a view shows; null when there is none, or it cannot be opened. */
  shown(id: string, where: 'tab' | 'panel', chat?: PanelChat | null): RepoState | null {
    const view = this.view(id, where, chat);
    return view && view.problem === null ? (this.repo(view.id) ?? null) : null;
  }

  #state(view: RepoView): RepoState {
    let repo = untrack(() => this.#repos.get(view.id));
    // A file's tab found it first: a list has it now.
    const found = repo ? undefined : untrack(() => this.#located.get(view.id));
    if (found) {
      this.#located.delete(view.id);
      this.#repos.set(view.id, found);
      return found;
    }
    if (!repo) {
      const { api, ops, storage, now, askPublish } = this.#deps;
      repo = new RepoState(view, { api, ops, storage, now, askPublish, onstale: () => this.#stale(view.id) });
      this.#repos.set(view.id, repo);
    }
    return repo;
  }

  repo(repoId: string): RepoState | undefined {
    return this.#repos.get(repoId) ?? this.#located.get(repoId);
  }

  /** The project that lists a checkout; null for one that only a file's tab found. */
  projectOf(repoId: string): string | null {
    for (const [id, p] of this.#projects) if (p.repos.some((r) => r.id === repoId)) return id;
    return null;
  }

  // ---- The checkout of a file ----

  /**
   * The deepest listed checkout whose folder holds the file at `path` (absolute), and its path there in
   * lower case. Case and the kind of separator do not count, as on Windows.
   */
  #holding(id: string, path: string): { repo: RepoState; rel: string } | null {
    const file = pathKey(path);
    let best: { view: RepoView; dir: string } | null = null;
    for (const view of this.project(id).repos) {
      const dir = pathKey(view.path);
      if (view.problem !== null || !file.startsWith(`${dir}/`)) continue;
      if (!best || dir.length > best.dir.length) best = { view, dir };
    }
    const repo = best && this.repo(best.view.id);
    return best && repo ? { repo, rel: file.slice(best.dir.length + 1) } : null;
  }

  /**
   * The state of the checkout that holds the file at `path` (absolute). A file's tab looks at it while
   * it shows, so that what it says of the file follows HEAD and the index.
   */
  checkoutOf(id: string | null | undefined, path: string): RepoState | null {
    return id ? (this.#holding(id, path)?.repo ?? null) : null;
  }

  /**
   * What the status of the project's checkout that holds the file at `path` (absolute) says of
   * whether its HEAD holds it (`seemsInHead`), before the file's own checkout is found; false where
   * none holds it, null while that checkout's changes are not read.
   */
  seemsInHead(id: string | null | undefined, path: string): boolean | null {
    const held = id ? this.#holding(id, path) : null;
    if (!held) return false;
    const files = held.repo.detail?.files;
    return files ? seemsInHead(files, held.rel) : null;
  }

  /** Git marks the file at `path` (absolute) as in conflict: its tab's Diff chip reads Merge. */
  conflicted(id: string | null | undefined, path: string): boolean {
    const held = id ? this.#holding(id, path) : null;
    if (!held) return false;
    return held.repo.files.some((f) => f.group === 'conflict' && f.path.toLowerCase() === held.rel);
  }

  /** The panel and the tab show this repository; in the panel of a worktree's chat only that chat's. */
  pick(id: string, repoId: string, chat?: PanelChat | null): void {
    const view = this.project(id).repos.find((r) => r.id === repoId);
    if (!view) return;
    const worktree = this.worktreeOf(id, chat);
    if (worktree && chat) {
      const own = worktree.id === repoId;
      this.#patch(id, { instead: own ? null : { chat: chat.session.id, repo: repoId } });
      if (own) return;
    }
    if (view.kind === 'worktree') {
      this.#patch(id, { gone: null, inTab: view.id });
      return;
    }
    this.#patch(id, { gone: null, inTab: null, picked: view.key });
    this.#deps.storage.setPicked(id, view.key);
  }

  /** A checkout in the Git tab only: a worktree of the refs. Its repository's main one is the pick. */
  showInTab(id: string, repoId: string): void {
    const p = this.project(id);
    const view = p.repos.find((r) => r.id === repoId);
    if (view && view.kind !== 'worktree') this.pick(id, repoId);
    else this.#patch(id, { gone: null, inTab: repoId });
  }

  /** A worktree of the refs in the Git tab; the list may not have it yet. */
  showWorktree(id: string, ref: WorktreeRef): void {
    if (ref.repo === null) return;
    if (!this.project(id).repos.some((r) => r.id === ref.repo))
      this.#state({
        id: ref.repo,
        key: ref.path.toLowerCase(),
        name: ref.name,
        rel: ref.path,
        path: ref.path,
        kind: ref.main ? 'nested' : 'worktree',
        parent: null,
        worktree: ref.main
          ? null
          : { origin: ref.origin, worktreeId: ref.worktreeId, chats: ref.chats, locked: ref.locked },
        identity: null,
        brief: null,
        problem: null,
      });
    this.showInTab(id, ref.repo);
  }

  /** The worktrees of a project's repositories. */
  worktrees(id: string): WorktreeRef[] {
    return this.project(id).repos.flatMap((r) =>
      r.worktree === null
        ? []
        : [
            {
              path: r.path,
              name: r.name,
              branch: r.brief?.head.branch ?? null,
              oid: r.brief?.head.oid ?? null,
              main: false,
              shown: false,
              locked: r.worktree.locked,
              missing: r.problem?.kind === 'missing',
              origin: r.worktree.origin,
              repo: r.problem === null ? r.id : null,
              worktreeId: r.worktree.worktreeId,
              chats: r.worktree.chats,
            },
          ],
    );
  }

  /** Reads the brief state of every listed repository (the menu opened), a few at a time. */
  async refreshBriefs(id: string): Promise<void> {
    const p = this.project(id);
    const waiting = p.repos.filter((r) => r.problem === null && r.kind !== 'worktree').map((r) => r.id);
    const worker = async (): Promise<void> => {
      for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
        try {
          const r = await this.#deps.api.gitRepo(next, 'brief');
          if (r.status === 'ok') this.#brief(id, next, r.data.brief);
        } catch {
          // The row keeps what it knew.
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
  }

  #brief(id: string, repo: string, brief: RepoBrief): void {
    this.#patch(id, { repos: this.project(id).repos.map((r) => (r.id === repo ? { ...r, brief } : r)) });
  }

  // ---- Freshness ----

  /**
   * A view of the project shows: it is watched until the last one is gone. A tree of files also keeps
   * the files of every listed checkout (its marks). Call it in an effect.
   */
  attach(id: string, need: LookWhere = 'panel'): () => void {
    return untrack(() => {
      const book = this.#book(id);
      book.views++;
      if (need === 'tree') {
        book.trees++;
        this.#followTrees(id);
      }
      if (book.watch === null) {
        book.watch = { id: null, ended: false };
        book.folderLost = false;
        void this.#watch(id, book.watch);
      } else if (book.folderLost) void this.#list(id, true);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        book.views--;
        if (need === 'tree' && --book.trees === 0) this.#followTrees(id);
        if (book.views > 0 || book.watch === null) return;
        book.watch.ended = true;
        if (book.watch.id !== null) this.#unwatch(book.watch.id);
        book.watch = null;
      };
    });
  }

  /** While a tree shows, every listed checkout that can be read keeps its files. */
  #followTrees(id: string): void {
    const book = this.#book(id);
    const listed = book.trees > 0 ? this.project(id).repos.filter((r) => r.problem === null) : [];
    const keep = new Set(listed.map((r) => r.id)); // eslint-disable-line svelte/prefer-svelte-reactivity -- gone with the call
    for (const [repo, release] of book.treeLooks) {
      if (keep.has(repo)) continue;
      release();
      book.treeLooks.delete(repo);
    }
    for (const view of listed) {
      if (book.treeLooks.has(view.id)) continue;
      const repo = untrack(() => this.repo(view.id));
      if (repo) book.treeLooks.set(view.id, repo.look('tree'));
    }
  }

  // ---- Marks of the tree ----

  /** The letters and folder marks of a project's checkouts; none while none was read. */
  marks(id: string): Marks {
    let marks = this.#marks.get(id);
    if (!marks) {
      marks = new ProjectMarks(() =>
        marksOf(
          this.project(id)
            .repos.filter((r) => r.problem === null)
            .map((r) => ({ top: r.path, files: this.repo(r.id)?.detail?.files ?? NO_FILES })),
        ),
      );
      this.#marks.set(id, marks);
    }
    return marks.marks;
  }

  /** The letter of a file of a project's tree. */
  letter(id: string, path: string): TreeLetter | null {
    return letterAt(this.marks(id), path);
  }

  /** Whether a folder has changes below it, in whichever project's tree shows it. */
  folderMark(path: string): FolderMark | null {
    for (const id of this.#marks.keys()) {
      const mark = folderAt(this.marks(id), path);
      if (mark) return mark;
    }
    return null;
  }

  // ---- A file of a tab ----

  /** Which diff a file's tab shows. */
  diffSource(tabId: string): TabSource {
    return this.#sources.get(tabId) ?? HEAD_SOURCE;
  }

  /** A row of the Changes panel says which; null: against the last commit again. */
  setDiffSource(tabId: string, source: TabSource | null): void {
    if (source === null || source.kind === 'head') this.#sources.delete(tabId);
    else this.#sources.set(tabId, source);
  }

  /**
   * The repository of a tab's file (the deepest one, also in a folder outside the project's), or the
   * state of its folder.
   */
  async locate(target: TabTarget): Promise<Located> {
    const root = await this.#deps.rootOf(target);
    if (!root) return { kind: 'gone' };
    let r: Awaited<ReturnType<GitApi['gitLocate']>>;
    try {
      r = await this.#deps.api.gitLocate(root.id, target.path);
    } catch (e) {
      r = { status: 'error', error: errorOf(e) };
    }
    if (r.status === 'error') return { kind: 'failed', error: r.error };
    if (r.data.kind === 'state') return { kind: 'state', folder: r.data.folder };
    const { repo: id, path } = r.data;
    return { kind: 'found', repo: untrack(() => this.repo(id)) ?? this.#locatedState(id), path };
  }

  /** A checkout no project lists: it is read while a view looks at it, and never watched. */
  #locatedState(id: string): RepoState {
    const { api, ops, storage, now, askPublish } = this.#deps;
    const view: RepoView = {
      id,
      key: id,
      name: '',
      rel: '',
      path: '',
      kind: 'root',
      parent: null,
      worktree: null,
      identity: null,
      brief: null,
      problem: null,
    };
    const repo = new RepoState(view, {
      api,
      ops,
      storage,
      now,
      askPublish,
      onstale: () => this.#located.delete(id),
    });
    this.#located.set(id, repo);
    return repo;
  }

  async #watch(id: string, watch: { id: number | null; ended: boolean }): Promise<void> {
    if (this.project(id).folder === null) this.#patch(id, { scanning: true });
    const channel = this.#deps.channel();
    channel.onmessage = (event) => {
      if (!watch.ended) this.heard(id, event);
    };
    try {
      const r = await this.#deps.api.gitWatch(id, channel);
      if (r.status === 'ok' && watch.ended) this.#unwatch(r.data);
      else if (r.status === 'ok') watch.id = r.data;
    } catch {
      // Not watched; the list and what shows are read all the same.
    }
    if (watch.ended) return;
    // What happened while nobody watched was not heard.
    for (const view of this.project(id).repos) this.#repos.get(view.id)?.missed();
    await this.#list(id, false);
  }

  #unwatch(watch: number): void {
    this.#deps.api.gitUnwatch(watch).catch(() => {
      // The core is gone, and its watches with it.
    });
  }

  /** What a watch of the project says. */
  heard(id: string, event: GitEvent): void {
    if (event.kind === 'repos') this.#take(id, event.list as RepoList);
    else if (event.kind === 'watchLost') {
      const lost = event.repo ?? null;
      if (lost !== null) this.#repos.get(lost)?.lost();
      // The folder: its list is asked for again whenever it shows.
      else this.#book(id).folderLost = true;
    } else if (event.kind === 'changed') this.#repos.get(event.repo)?.changed(event.what);
    else this.#repos.get(event.repo)?.fetched();
  }

  /** The window has the focus again. */
  focused(): void {
    for (const repo of this.#repos.values()) repo.focused();
    for (const [id, book] of this.#books) if (book.folderLost && book.views > 0) void this.#list(id, true);
  }

  #stale(repoId: string): void {
    for (const [id, p] of this.#projects) if (p.repos.some((r) => r.id === repoId)) void this.#list(id, true);
  }

  // ---- What a click does to the folder ----

  /** `git init` in the project's folder; `branch`: its first branch, else the user's. */
  async createRepository(id: string, branch: string | null = null): Promise<boolean> {
    return this.#folder(id, 'create', () => this.#deps.api.gitInit(id, branch));
  }

  /** The branch a new repository in the project's folder would start on; null: it cannot be read. */
  async firstBranch(id: string): Promise<{ name: string; configured: boolean } | null> {
    try {
      const r = await this.#deps.api.gitFirstBranch(id);
      return r.status === 'ok' ? r.data : null;
    } catch {
      return null;
    }
  }

  /** Lets Monolith's git work in a folder of another Windows user. */
  async trust(id: string, path: string): Promise<boolean> {
    return this.#folder(id, 'trust', () => this.#deps.api.gitTrustFolder(id, path));
  }

  /** Takes that back (Settings › Projects): Monolith's git refuses the folder again. */
  async untrust(id: string, path: string): Promise<boolean> {
    return this.#folder(id, 'trust', () => this.#deps.api.gitUntrustFolder(id, path));
  }

  /** The folders of other Windows users that are trusted in a project, or why they cannot be read. */
  async trustedFolders(id: string): Promise<{ folders: string[] } | { error: GitError }> {
    try {
      const r = await this.#deps.api.gitTrustedFolders(id);
      return r.status === 'ok' ? { folders: r.data } : { error: r.error };
    } catch (e) {
      return { error: errorOf(e) };
    }
  }

  async #folder(
    id: string,
    busy: 'create' | 'trust',
    change: () => Promise<GitResult<RepoList>>,
  ): Promise<boolean> {
    if (this.project(id).busy !== null) return false;
    this.#patch(id, { busy });
    try {
      const r = await change();
      if (r.status === 'ok') this.#take(id, r.data);
      else this.#patch(id, { error: r.error });
      return r.status === 'ok';
    } catch (e) {
      this.#patch(id, { error: errorOf(e) });
      return false;
    } finally {
      this.#patch(id, { busy: null });
    }
  }

  /** The clone into the folder ended: the list, with what came. */
  cloned(id: string): void {
    void this.rescan(id);
  }

  // ---- Worktrees ----

  newWorktree(request: WorktreeRequest): void {
    this.#deps.askWorktree(request);
  }

  /** "Remove" of a worktree: one of Monolith's by its row, another by its folder. */
  removeWorktree({ repoId, path }: { repoId: string; path: string }): void {
    const ref = this.repo(repoId)?.refs?.worktrees.find((w) => w.path === path);
    this.#deps.askRemoval(ref?.worktreeId ? { worktreeId: ref.worktreeId } : { repoId, path });
  }
}
