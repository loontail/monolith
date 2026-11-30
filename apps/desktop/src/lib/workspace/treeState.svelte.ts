// The Files tree of one folder: its listings, which folders are open, what
// is selected and focused, and where it was scrolled. One state per folder path for the run, so a
// panel switch or another tab's folder never folds it; the open folders (500 at most) and the scroll
// are also kept in `localStorage` for the next start. Listings outlive the view: showing it again
// (under the same root or another one of the same folder) lists the folders that show anew, quietly,
// over the rows it had. Every folder that shows open is listed, also one that was open inside a
// closed folder when it opens; a listing ends in its entries or in an error with Try again, also
// when the core does not answer, and only the newest answer of a folder is taken.

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { FsChangeBatch, RootInfo } from '$lib/ipc/bindings';
import type { WorkspaceApi } from '$lib/workspace';
import { ancestorsOf, type Folder, movedPath, parentOf, sortEntries } from './tree';

/** Open folders kept for the next start at most. */
export const KEPT_OPEN = 500;
/** A listing without an answer this long says it failed (an answer that comes later still counts). */
export const LIST_MS = 10_000;
const KEY = 'monolith.files.tree.';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function storage(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

interface Kept {
  open: string[];
  scrollTop: number;
}

function readKept(path: string, s: Store | null): Kept {
  try {
    const raw: unknown = JSON.parse(s?.getItem(KEY + path.toLowerCase()) ?? 'null');
    if (typeof raw !== 'object' || raw === null) return { open: [], scrollTop: 0 };
    const r = raw as Record<string, unknown>;
    const open = Array.isArray(r.open) ? r.open.filter((p): p is string => typeof p === 'string') : [];
    const scrollTop = typeof r.scrollTop === 'number' && r.scrollTop >= 0 ? r.scrollTop : 0;
    return { open: open.slice(0, KEPT_OPEN), scrollTop };
  } catch {
    return { open: [], scrollTop: 0 };
  }
}

export class TreeState {
  readonly path: string;
  readonly folders = new SvelteMap<string, Folder>();
  readonly open = new SvelteSet<string>();
  readonly selected = new SvelteSet<string>();
  /** The row that has the tree's focus. */
  focused = $state<string | null>(null);
  /** Where a Shift click selects from. */
  anchor: string | null = null;
  scrollTop = 0;
  /** The top folder could not be read. */
  failed = $state(false);
  #root: RootInfo | null = null;
  #api: Pick<WorkspaceApi, 'fsList'>;
  #store: Store | null;
  #saving: ReturnType<typeof setTimeout> | undefined;
  /** The rows `doubt` was told of last, case aside. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  #doubted = new Set<string>();
  /** The newest listing asked of each folder that has not answered: an older answer is dropped. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  #asked = new Map<string, number>();
  #asks = 0;

  constructor(path: string, api: Pick<WorkspaceApi, 'fsList'>, store: Store | null = storage()) {
    this.path = path;
    this.#api = api;
    this.#store = store;
    const kept = readKept(path, store);
    for (const p of kept.open) this.open.add(p);
    this.scrollTop = kept.scrollTop;
  }

  get root(): RootInfo | null {
    return this.#root;
  }

  /**
   * The folder shows (again): its top and the open folders that show are listed, quietly over the
   * rows they had. Another root of the same folder (a chat's, the project's) lists the same entries,
   * so its rows stay too. What does not show was not watched while the panel was away: it is
   * forgotten, and listed when it opens.
   */
  show(root: RootInfo): void {
    this.#root = root;
    for (const key of [...this.folders.keys()]) if (!this.#shows(key)) this.folders.delete(key);
    this.#listFrom('');
  }

  /** An open folder whose folders are open too: its rows show. The top always does. */
  #shows(path: string): boolean {
    return path === '' || (this.open.has(path) && this.#reachable(path));
  }

  /** Open folders whose parents are open too (the rest wait until they are). */
  #reachable(path: string): boolean {
    return ancestorsOf(path).every((a) => this.open.has(a));
  }

  /** `path` and the open folders below it that show are listed, quietly over their rows. */
  #listFrom(path: string): void {
    void this.list(path, true);
    for (const p of [...this.open])
      if ((path === '' || p.startsWith(`${path}/`)) && this.#reachable(p)) void this.list(p, true);
  }

  /** Every open folder that shows and has no listing is listed. */
  fill(): void {
    for (const p of [...this.open]) if (this.#reachable(p) && !this.folders.has(p)) void this.list(p);
  }

  /** Reads one folder; `quiet` keeps its rows while it reads. */
  async list(path: string, quiet = false): Promise<void> {
    const root = this.#root;
    if (!root) return;
    const asked = ++this.#asks;
    this.#asked.set(path, asked);
    const newest = () => this.#asked.get(path) === asked;
    if (!quiet || !this.folders.has(path))
      this.folders.set(path, { status: 'loading', entries: [], truncated: false });
    // No answer: the folder says so, with Try again, instead of turning for good.
    const late = setTimeout(() => {
      if (newest() && this.folders.get(path)?.status === 'loading') this.#failed(path, null);
    }, LIST_MS);
    try {
      const listed = await this.#api.fsList(root.id, path);
      if (!newest()) return;
      if (listed.status === 'ok') {
        this.folders.set(path, {
          status: 'ok',
          entries: sortEntries(listed.data.entries),
          truncated: listed.data.truncated,
        });
        if (path === '') this.failed = false;
      } else this.#failed(path, listed.error.code);
    } catch {
      if (newest()) this.#failed(path, null);
    } finally {
      clearTimeout(late);
      if (newest()) this.#asked.delete(path);
    }
  }

  #failed(path: string, code: string | null | undefined): void {
    // A folder that is gone leaves the tree; one that cannot be read says so.
    if (path !== '' && code === 'notFound') {
      this.folders.delete(path);
      this.open.delete(path);
      this.#save();
      return;
    }
    this.folders.set(path, { status: 'failed', entries: [], truncated: false });
    if (path === '') this.failed = true;
  }

  /** Opens or closes a folder. */
  toggle(path: string): void {
    if (this.open.has(path)) this.open.delete(path);
    else this.expand(path);
    this.#save();
  }

  /**
   * Opens a folder: it and the open folders inside it that show with it are listed (quietly over
   * what they had, which the disk may have changed since).
   */
  expand(path: string): void {
    if (!this.open.has(path)) this.open.add(path);
    this.#listFrom(path);
    this.#save();
  }

  /** Every open folder closes. */
  collapseAll(): void {
    this.open.clear();
    this.#save();
  }

  /** The folders above `path` open, so its row shows. */
  async reveal(path: string): Promise<void> {
    const need = ancestorsOf(path);
    for (const folder of need) {
      if (!this.open.has(folder)) this.open.add(folder);
      if (this.folders.get(folder)?.status !== 'ok') await this.list(folder, true);
    }
    // What was open inside the folders that opened shows with them.
    this.fill();
    if (need.length > 0) this.#save();
  }

  /** F5 and Refresh: every listed folder is read again, nothing folds. */
  refresh(): void {
    for (const path of [...this.folders.keys()]) void this.list(path, true);
  }

  /** What the watcher saw: the folders it touched that are listed are read again. */
  changed(batch: FsChangeBatch): void {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
    const again = new Set<string>();
    if (batch.rescan) for (const path of this.folders.keys()) again.add(path);
    for (const c of batch.changes) {
      const parent = parentOf(c.path);
      if (this.folders.has(parent)) again.add(parent);
      if (c.kind === 'removed' && this.folders.has(c.path)) {
        this.folders.delete(c.path);
        this.open.delete(c.path);
      }
    }
    for (const top of batch.folders)
      for (const path of this.folders.keys())
        if (top === '' || path === '' || path === top || path.startsWith(`${top}/`)) again.add(path);
    for (const path of again) void this.list(path, true);
  }

  /**
   * Rows another source calls gone from the disk (git's deleted files): their folders are read
   * again, once per row for as long as it says so, so that the rows are the disk's and not a change
   * the watcher missed.
   */
  doubt(paths: readonly string[]): void {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
    const now = new Set(paths.map((p) => p.toLowerCase()));
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
    const again = new Set<string>();
    for (const path of paths) if (!this.#doubted.has(path.toLowerCase())) again.add(parentOf(path));
    this.#doubted = now;
    for (const folder of again) if (this.folders.get(folder)?.status === 'ok') void this.list(folder, true);
  }

  /**
   * A rename or move: open folders and the selection follow, and the open folders that moved are
   * listed under their new paths (their old listings are gone).
   */
  moved(from: string, to: string): void {
    const move = (set: SvelteSet<string>): string[] => {
      const out: string[] = [];
      for (const path of [...set]) {
        const next = movedPath(path, from, to);
        if (next === null) continue;
        set.delete(path);
        set.add(next);
        out.push(next);
      }
      return out;
    };
    const opened = move(this.open);
    move(this.selected);
    for (const path of [...this.folders.keys()])
      if (movedPath(path, from, to) !== null) this.folders.delete(path);
    const follow = (path: string | null) => (path === null ? null : (movedPath(path, from, to) ?? path));
    this.focused = follow(this.focused);
    this.anchor = follow(this.anchor);
    if (opened.length > 0) this.fill();
    this.#save();
  }

  /** Keeps where it was scrolled (and saves it a little later). */
  scrolled(top: number): void {
    this.scrollTop = top;
    this.#save();
  }

  #save(): void {
    clearTimeout(this.#saving);
    this.#saving = setTimeout(() => {
      try {
        const open = [...this.open].slice(0, KEPT_OPEN);
        this.#store?.setItem(
          KEY + this.path.toLowerCase(),
          JSON.stringify({ open, scrollTop: this.scrollTop }),
        );
      } catch {
        // Full or blocked: the next start opens it folded.
      }
    }, 300);
  }
}

/** The trees of the run, by folder path (case aside). */
export class TreeStates {
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  #trees = new Map<string, TreeState>();
  readonly #api: Pick<WorkspaceApi, 'fsList'>;

  constructor(api: Pick<WorkspaceApi, 'fsList'>) {
    this.#api = api;
  }

  of(path: string): TreeState {
    const key = path.toLowerCase();
    let tree = this.#trees.get(key);
    if (!tree) {
      tree = new TreeState(path, this.#api);
      this.#trees.set(key, tree);
    }
    return tree;
  }
}
