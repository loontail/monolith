// A checkout's commits as the graph shows them: streamed while
// git prints, laid out as they come, 20 000 at a time. A read that starts over replaces the rows once
// it has as many as are on screen, so the view stays where it is; one that is not needed any more is
// not heard. A stash is a row right before the commit it was made on, its line to it dashed. A read
// is done once every row its answer counts is here: the webview fetches a chunk of 8 KB or more
// once it is told of it, which may be after the answer. One that ended without them (the core cut
// it off) is not heard after its answer: the next page reads its late rows again, once. A page goes
// on from the tips its rows were read from and in their order, whatever was asked or found since.
// While a read from the top streams, the list keeps the height the rows before it had (`kept`):
// its scroll bar never shrinks to grow back.

import {
  gitApi,
  gitChannel,
  type Author,
  type GitApi,
  type GitError,
  type GraphChunk,
  type StashRef,
} from '../api';
import { errorOf } from '../errors';
import { createLayout, type CellRow, type Layout } from './layout';

/** Commits one read asks for. */
export const PAGE = 20_000;
/** Further commits are read this many rows before the end. */
export const AHEAD = 400;

/** The rows a read's chunks brought, heard or not, and a wait for as many as its answer counts. */
function arrivals() {
  let came = 0;
  let wanted = Infinity;
  let done = () => {};
  return {
    took(rows: number) {
      came += rows;
      if (came >= wanted) done();
    },
    all(total: number): Promise<void> {
      if (came >= total) return Promise.resolve();
      wanted = total;
      return new Promise((resolve) => (done = resolve));
    },
  };
}

export interface GraphCommit {
  readonly id: string;
  readonly parents: readonly string[];
  readonly author: Author;
  /** When it entered the history (commit time): the graph's order goes by it. */
  readonly at: number;
  readonly subject: string;
  /** The row is this stash (its id is the stash's commit). */
  readonly stash?: StashRef;
  /** Its lines to its parents are dashed. */
  readonly dashed?: boolean;
}

export interface GraphDeps {
  api: GitApi;
  channel: () => ReturnType<typeof gitChannel<GraphChunk>>;
  /** Commits one read asks for: `PAGE`. */
  page: number;
}

const NOBODY: Author = { name: '', email: '' };

/** A stash's row. */
const stashRow = (stash: StashRef): GraphCommit => ({
  id: stash.oid,
  parents: stash.base ? [stash.base] : [],
  author: NOBODY,
  at: stash.at,
  subject: stash.message,
  stash,
  dashed: true,
});

/** What one read from the top has brought, and the pages after it. */
class Rows {
  readonly commits: GraphCommit[] = [];
  readonly cells: CellRow[] = [];
  readonly index = new Map<string, number>();
  readonly authors: Author[] = [];
  layout: Layout;
  /** Commits git gave, without the stashes among them: where the next page starts. */
  read = 0;
  /** The commits the read started from: its pages start from them too. */
  readonly tips: readonly string[];
  /** The order git gave the commits in, as their first chunk says; its pages ask for it. */
  ordered: boolean | null = null;
  /**
   * Git has older commits after them: so it is until the read's answer says otherwise, also for a
   * read that never answers (another one started, or the core cut it off).
   */
  more: boolean;
  /** The stashes whose commit has not come yet, by that commit. */
  readonly #stashes = new Map<string, StashRef[]>();
  readonly #head: string | null;
  /** The line of the uncommitted changes is drawn (`createLayout`). */
  changes: boolean;

  constructor(
    head: string | null,
    tips: readonly string[] = [],
    stashes: readonly StashRef[] = [],
    changes = false,
  ) {
    this.#head = head;
    this.tips = tips;
    this.more = tips.length > 0;
    this.changes = changes;
    this.layout = createLayout(head, changes);
    for (const stash of stashes) {
      if (!stash.base) continue;
      const list = this.#stashes.get(stash.base);
      if (list) list.push(stash);
      else this.#stashes.set(stash.base, [stash]);
    }
  }

  take(chunk: GraphChunk): void {
    this.ordered ??= chunk.ordered;
    this.authors.push(...chunk.authors);
    const added: GraphCommit[] = [];
    for (const { id, parents, author, at, subject } of chunk.rows) {
      const stashes = this.#stashes.get(id);
      if (stashes) {
        this.#stashes.delete(id);
        added.push(...stashes.map(stashRow));
      }
      added.push({ id, parents, author: this.authors[author] ?? NOBODY, at, subject });
    }
    this.read += chunk.rows.length;
    for (const commit of added) {
      this.index.set(commit.id, this.commits.length);
      this.commits.push(commit);
    }
    for (const cell of this.layout.push(added)) this.cells.push(cell);
  }

  /** Lays the rows out again, with the changes' line or without; further pages go on from there. */
  relay(changes: boolean): void {
    this.changes = changes;
    this.layout = createLayout(this.#head, changes);
    this.cells.length = 0;
    for (const cell of this.layout.push(this.commits)) this.cells.push(cell);
  }
}

export class GraphStore {
  state = $state<'empty' | 'loading' | 'ready' | 'failed'>('empty');
  /** A read is under way. */
  busy = $state(false);
  error = $state.raw<GitError | null>(null);
  /** Lanes of the widest row. */
  lanes = $state(1);
  /** Changes with the rows. */
  version = $state(0);
  /** Rows the list keeps its height for while a read from the top streams in place of them. */
  kept = $state(0);

  /** The last row that is on screen: a new read replaces the rows when it has that one. */
  lastShown = 0;

  #rows = new Rows(null);
  #head: string | null = null;
  /** None until the status says so: the row of the changes and their lane come with it. */
  #changes = false;
  #tips: readonly string[] = [];
  #stashes: readonly StashRef[] = [];
  /** Which read is heard. */
  #read = 0;
  #asked = '';
  /** The read under way. */
  #work: Promise<void> = Promise.resolve();
  readonly #repo: string;
  readonly #deps: GraphDeps;

  constructor(repo: string, deps: Partial<GraphDeps> = {}) {
    this.#repo = repo;
    this.#deps = {
      api: deps.api ?? gitApi,
      channel: deps.channel ?? gitChannel<GraphChunk>,
      page: deps.page ?? PAGE,
    };
  }

  get commits(): readonly GraphCommit[] {
    void this.version;
    return this.#rows.commits;
  }

  get cells(): readonly CellRow[] {
    void this.version;
    return this.#rows.cells;
  }

  /** There are older commits than the rows. */
  get more(): boolean {
    void this.version;
    return this.#rows.more;
  }

  /**
   * There are uncommitted changes: their line goes to HEAD in lane 0, and a stash on HEAD stands beside it.
   * The rows that are read are laid out again when it changes.
   */
  get changes(): boolean {
    return this.#changes;
  }

  set changes(on: boolean) {
    if (on === this.#changes) return;
    this.#changes = on;
    this.#rows.relay(on);
    this.#changed();
  }

  /** The commit the uncommitted changes stand on. */
  get head(): string | null {
    void this.version;
    return this.#head;
  }

  /** The rows stand in git's date order: no commit before all of its children. */
  get ordered(): boolean {
    void this.version;
    return this.#rows.ordered === true;
  }

  /** The row of a commit that was read; -1. */
  indexOf(id: string): number {
    void this.version;
    return this.#rows.index.get(id) ?? -1;
  }

  /**
   * Reads from the top when the tips, HEAD or the stashes are others than last time, or when that
   * read failed.
   */
  async follow(
    tips: readonly string[],
    head: string | null,
    stashes: readonly StashRef[] = [],
  ): Promise<void> {
    const asked = `${head ?? ''} ${[...tips].sort().join(' ')} ${stashes.map((s) => `${s.oid}:${s.message}`).join(' ')}`;
    if (asked === this.#asked) return;
    this.#asked = asked;
    this.#stashes = stashes;
    await this.reload(tips, head);
  }

  reload(tips: readonly string[], head: string | null): Promise<void> {
    this.#work = this.#top(tips, head);
    return this.#work;
  }

  async #top(tips: readonly string[], head: string | null): Promise<void> {
    const read = ++this.#read;
    this.#tips = tips;
    this.error = null;
    if (tips.length === 0) {
      this.#show(new Rows(head, tips, this.#stashes, this.#changes), head);
      this.busy = false;
      this.state = 'ready';
      return;
    }
    const first = this.#rows.commits.length === 0;
    if (first) this.state = 'loading';
    this.busy = true;
    const next = new Rows(head, tips, this.#stashes, this.#changes);
    const before = this.#rows.commits.length;
    // As many as were there: a page that was scrolled to stays.
    const limit = Math.max(this.#deps.page, Math.min(this.#rows.read, this.lastShown + AHEAD));
    const channel = this.#deps.channel();
    const rows = arrivals();
    let open = true;
    channel.onmessage = (chunk) => {
      rows.took(chunk.rows.length);
      if (!open || read !== this.#read) return;
      next.take(chunk);
      if (next === this.#rows) this.#changed();
      else if (first || next.commits.length > this.lastShown) {
        this.kept = first ? 0 : before;
        this.#show(next, head);
      }
    };
    try {
      const r = await this.#deps.api.gitGraph(this.#repo, [...tips], 0, limit, null, channel);
      if (read !== this.#read) return;
      if (r.status === 'ok') await rows.all(r.data.total);
      if (read !== this.#read) return;
      if (r.status === 'ok') {
        next.more = r.data.more;
        // Also when there is less than was there.
        this.kept = 0;
        this.#show(next, head);
        this.state = 'ready';
      } else this.#fail(r.error);
    } catch (e) {
      if (read === this.#read) this.#fail(errorOf(e));
    } finally {
      open = false;
      if (read === this.#read) {
        this.busy = false;
        this.kept = 0;
      }
    }
  }

  /** Older commits after those that are here. */
  loadMore(): Promise<void> {
    if (this.more && !this.busy) this.#work = this.#page();
    return this.#work;
  }

  async #page(): Promise<void> {
    const read = this.#read;
    const rows = this.#rows;
    const before = rows.read;
    this.busy = true;
    this.error = null;
    // Authors are numbered per read.
    rows.authors.length = 0;
    const channel = this.#deps.channel();
    const came = arrivals();
    let open = true;
    channel.onmessage = (chunk) => {
      came.took(chunk.rows.length);
      if (!open || read !== this.#read) return;
      rows.take(chunk);
      this.#changed();
    };
    const { tips, ordered } = rows;
    try {
      const r = await this.#deps.api.gitGraph(
        this.#repo,
        [...tips],
        before,
        this.#deps.page,
        ordered,
        channel,
      );
      if (read !== this.#read) return;
      // The next page starts where this one ends, its authors numbered anew.
      if (r.status === 'ok') await came.all(r.data.total);
      if (read !== this.#read) return;
      if (r.status === 'ok') {
        rows.more = r.data.more && rows.read > before;
        this.#changed();
      } else this.#fail(r.error);
    } catch (e) {
      if (read === this.#read) this.#fail(errorOf(e));
    } finally {
      open = false;
      if (read === this.#read) this.busy = false;
    }
  }

  /** The last read from the top starts from this commit, so reading on comes to it. */
  startsFrom(id: string): boolean {
    return this.#tips.includes(id);
  }

  /** The row of a commit, read as far as it stands; -1 when the history does not have it. */
  async ensure(id: string): Promise<number> {
    for (;;) {
      const at = this.indexOf(id);
      if (at >= 0 || this.state === 'failed' || !(this.busy || this.more)) return at;
      await this.loadMore();
    }
  }

  /** The rows are not those of the checkout any more (it was closed). */
  stop(): void {
    this.#read++;
    this.#asked = '';
    this.busy = false;
    this.kept = 0;
  }

  #show(rows: Rows, head: string | null): void {
    // Read while the changes came or went.
    if (rows.changes !== this.#changes) rows.relay(this.#changes);
    this.#rows = rows;
    this.#head = head;
    if (this.state === 'loading' && rows.commits.length > 0) this.state = 'ready';
    this.#changed();
  }

  #changed(): void {
    this.lanes = this.#rows.layout.lanes;
    this.version++;
  }

  #fail(error: GitError): void {
    // It ended with the last view that looked: whoever looks next asks again.
    const ended = error.code === 'cancelled';
    this.error = ended ? null : error;
    this.#asked = '';
    if (this.#rows.commits.length > 0) this.state = ended ? 'ready' : 'failed';
    else this.state = ended ? 'empty' : 'failed';
  }
}
