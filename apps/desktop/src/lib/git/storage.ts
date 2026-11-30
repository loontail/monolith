// What the Git views keep in the webview's storage: the repository
// picked in each project, the commit messages that were not used yet, the checkouts whose commit
// button also pushes, whether diffs show split and whether the files of a commit show as a tree,
// what each checkout's graph is filtered by (Find, Solo) and where the Find window stands.
// One record, written 300 ms after the last change; the entries that were used last are kept.

export const GIT_KEY = 'monolith.git.v1';
export const SAVE_MS = 300;
const MOST = 500;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** `key` is the last one used; '' forgets it. The first ones give way. */
function put(map: Map<string, string>, key: string, value: string): void {
  map.delete(key);
  if (value !== '') map.set(key, value);
  for (const first of map.keys()) {
    if (map.size <= MOST) break;
    map.delete(first);
  }
}

function texts(value: unknown): Map<string, string> {
  const entries = typeof value === 'object' && value !== null ? Object.entries(value) : [];
  return new Map(entries.filter((e): e is [string, string] => typeof e[1] === 'string').slice(-MOST));
}

function placeOf(value: unknown): { x: number; y: number } | null {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return typeof v.x === 'number' && typeof v.y === 'number' && Number.isFinite(v.x) && Number.isFinite(v.y)
    ? { x: v.x, y: v.y }
    : null;
}

export class GitStorage {
  readonly #store: Store | null;
  readonly #picked: Map<string, string>;
  readonly #drafts: Map<string, string>;
  readonly #pushes: Map<string, string>;
  readonly #finds: Map<string, string>;
  #findAt: { x: number; y: number } | null;
  #split: boolean;
  #tree: boolean;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(store: Store | null = GitStorage.#own()) {
    this.#store = store;
    const record = this.#read();
    this.#picked = texts(record.picked);
    this.#drafts = texts(record.drafts);
    this.#pushes = texts(record.pushes);
    this.#finds = texts(record.finds);
    this.#findAt = placeOf(record.findAt);
    this.#split = record.split === true;
    this.#tree = record.tree === true;
  }

  static #own(): Store | null {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  }

  #read(): Record<string, unknown> {
    try {
      const value: unknown = JSON.parse(this.#store?.getItem(GIT_KEY) ?? 'null');
      const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
      return record.v === 1 ? record : {};
    } catch {
      return {};
    }
  }

  /** The key of the repository the user picked in a project. */
  picked(projectId: string): string | null {
    return this.#picked.get(projectId) ?? null;
  }

  setPicked(projectId: string, key: string): void {
    put(this.#picked, projectId, key);
    this.#save();
  }

  /** The message of a checkout's next commit. */
  draft(key: string): string {
    return this.#drafts.get(key) ?? '';
  }

  setDraft(key: string, text: string): void {
    put(this.#drafts, key, text);
    this.#save();
  }

  /** The commit button of a checkout pushes after the commit (Commit and push). */
  pushes(key: string): boolean {
    return this.#pushes.has(key);
  }

  setPushes(key: string, on: boolean): void {
    put(this.#pushes, key, on ? 'push' : '');
    this.#save();
  }

  /** What a checkout's graph is filtered by, as `find.svelte.ts` keeps it; null: nothing. */
  find(key: string): unknown {
    const text = this.#finds.get(key);
    if (text === undefined) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return null;
    }
  }

  /** null forgets it. */
  setFind(key: string, value: unknown): void {
    put(this.#finds, key, value === null ? '' : JSON.stringify(value));
    this.#save();
  }

  /** Where the Find window was dragged to, px from the corner of the tab's body; null: its own place. */
  findAt(): { x: number; y: number } | null {
    return this.#findAt;
  }

  setFindAt(at: { x: number; y: number } | null): void {
    this.#findAt = at;
    this.#save();
  }

  /** Diffs of the Git tab show the two sides beside each other. */
  split(): boolean {
    return this.#split;
  }

  setSplit(on: boolean): void {
    this.#split = on;
    this.#save();
  }

  /** The files of a commit, a stash or several show as a tree of their folders, not as a list. */
  tree(): boolean {
    return this.#tree;
  }

  setTree(on: boolean): void {
    this.#tree = on;
    this.#save();
  }

  #save(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.flush(), SAVE_MS);
  }

  /** Writes now what waits to be written (the window goes). */
  flush(): void {
    if (this.#timer === null) return;
    clearTimeout(this.#timer);
    this.#timer = null;
    const record = {
      v: 1,
      picked: Object.fromEntries(this.#picked),
      drafts: Object.fromEntries(this.#drafts),
      pushes: Object.fromEntries(this.#pushes),
      finds: Object.fromEntries(this.#finds),
      findAt: this.#findAt,
      split: this.#split,
      tree: this.#tree,
    };
    try {
      this.#store?.setItem(GIT_KEY, JSON.stringify(record));
    } catch {
      // A full or closed storage: what was typed lasts for this run.
    }
  }
}
