// One checkout as the Git views show it: its state, refs and
// history, what is selected, the commit message, and every operation the user starts in it.
//
// - **Freshness without bursts.** One read of a kind runs, at most one more waits. A watch says what
//   changed; while an operation of Monolith runs, its own answer is the news. What nobody looks at is
//   read when somebody does, and what was read stays on screen meanwhile: a Git tab that comes back
//   shows its names at once and reads them again quietly.
// - **Only staging and unstaging show before the core has answered**; a refusal takes them back.

import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import {
  gitApi,
  gitChannel,
  type CommitView,
  type DiffSource,
  type GitApi,
  type GitError,
  type GitFailure,
  type GitOp,
  type GitResult,
  type OpNote,
  type OpResult,
  type PrList,
  type RefsView,
  type RepoChange,
  type Picks,
  type RangeView,
  type RepoDetail,
  type RepoLevel,
  type RepoView,
  type SwitchTarget,
} from './api';
import { groupsOf, withMoves, type Move } from './changes';
import { RepoLive } from './live.svelte';
import { errorOf, isStale } from './errors';
import { FindState } from './find.svelte';
import { GraphStore } from './graph/store.svelte';
import {
  classOf,
  type Answered,
  type GitOps,
  type OpClass,
  type OpTarget,
  type RunningOp,
} from './ops.svelte';
import { tipsByCommit } from './refs';
import type { Focus } from './solo';
import type { GitStorage } from './storage';
import { DONE_MS, stripOf, type Done, type StripState } from './strip';

/**
 * What the Git tab shows on its right. Several commits (`picks.ts`): `ids` in the graph's order, `id`
 * the one the keys are at, `anchor` the one Shift+click and Shift+arrows reach from.
 */
export type Selection =
  | { kind: 'work' }
  | { kind: 'commit'; id: string }
  | { kind: 'commits'; ids: readonly string[]; id: string; anchor: string }
  | { kind: 'stash'; oid: string };

/** What the centre shows of a file: its diff, or the commits that changed it (Blame opens its tab). */
export type CentreMode = 'diff' | 'history';

/** A file in place of the graph. */
export interface Centre {
  readonly source: DiffSource;
  readonly mode: CentreMode;
}

/** Where a view of a checkout shows: a tree of files only needs its files, without counts. */
export type LookWhere = 'tab' | 'panel' | 'tree';

/** A commit or a stash as it was read. */
export interface CommitRead {
  readonly view: CommitView | null;
  readonly error: GitError | null;
}

/** A run of commits as it was read. */
export interface RangeRead {
  readonly view: RangeView | null;
  readonly error: GitError | null;
}

type Read = 'detail' | 'refs' | 'prs';

/** A view's state older than this is read again when the window gets the focus, ms. */
export const FRESH_MS = 5000;
/** The open pull requests are asked for at most this often, ms. */
export const PRS_MS = 120_000;
/** Commits whose details are kept. */
const MOST_COMMITS = 50;
/** Runs of commits whose files are kept. */
const MOST_RANGES = 10;
/** A checkout that is not watched is read this often while it shows, ms. */
export const LOST_MS = 5000;
/** How long the commit button says what it did, ms. */
export const SENT_MS = 2000;

/** What the commit button did last: its commit, or the push after it, of the state it began in. */
export interface Sent {
  readonly op: GitOp;
  readonly before: RepoDetail | null;
}

const STATE: readonly RepoChange[] = ['workTree', 'index', 'head', 'refs', 'stash', 'op', 'config', 'fetch'];
/** What may have moved a commit or a name. */
const REFS: readonly RepoChange[] = ['head', 'refs', 'stash', 'fetch', 'config'];
const STAGING: readonly GitOp['op'][] = ['stage', 'stageAll', 'unstage', 'unstageAll'];

export interface RepoDeps {
  api: GitApi;
  ops: GitOps;
  storage: GitStorage;
  /** The list it came from is out of date. */
  onstale: () => void;
  now: () => number;
  /** Opens Publish: Add a remote on New repository, the push ticked. */
  askPublish: (repo: RepoState) => void;
}

export class RepoState implements OpTarget {
  readonly id: string;
  readonly graph: GraphStore;
  /** What the graph is filtered by, and the Find window. */
  readonly find: FindState;
  view = $state.raw<RepoView>() as RepoView;
  detail = $state.raw<RepoDetail | null>(null);
  loading = $state(false);
  error = $state.raw<GitError | null>(null);
  refs = $state.raw<RefsView | null>(null);
  refsError = $state.raw<GitError | null>(null);
  prs = $state.raw<PrList | null>(null);
  prsLoading = $state(false);
  selection = $state.raw<Selection>({ kind: 'work' });
  /** The row of the refs that is selected. */
  ref = $state<string | null>(null);
  centre = $state.raw<Centre | null>(null);
  /** The commit the graph is asked to go to. */
  reveal = $state.raw<{ readonly id: string } | null>(null);
  running = $state.raw<readonly RunningOp[]>([]);
  failure = $state.raw<{ readonly failure: GitFailure; readonly op: GitOp } | null>(null);
  note = $state.raw<OpNote | null>(null);
  /** An operation that ran long enough to be shown went well: the card says so for a moment. */
  done = $state.raw<Done | null>(null);
  /** The commit button runs: its commit, then its push. */
  sending = $state<'commit' | 'push' | null>(null);
  /** What the commit button did a moment ago: it says so for `SENT_MS`. */
  sent = $state.raw<Sent | null>(null);
  /** The submodules whose line was closed. */
  closed = $state('');
  /** Counts up with every state that was read or that an operation gave: what shows of a file may be old. */
  version = $state(0);

  #moves = $state.raw<readonly Move[]>([]);
  #draft = $state('');
  #amend = $state(false);
  #skipHooks = $state(false);
  #pushes = $state(false);
  #sentTimer: ReturnType<typeof setTimeout> | null = null;
  /** The draft that HEAD's message took the place of. */
  #before: string | null = null;
  /** The prepared message that was offered. */
  #offered: string | null = null;
  /** The message of the commit Undo took back, put into the box. */
  #restored: string | null = null;

  // Bookkeeping, never rendered: plain sets and maps on purpose.
  /* eslint-disable svelte/prefer-svelte-reactivity */
  #looks = 0;
  #tabs = 0;
  #trees = 0;
  /** What the last read asked for. */
  #level: RepoLevel = 'full';
  #dirty = true;
  /** The names may have moved while no tab looked: the next tab that looks reads them again. */
  #refsOld = false;
  #readAt = 0;
  #prsAt = 0;
  /** Operations that ended: a read that began before one of them is older than its answer. */
  #ends = 0;
  readonly #commits = new SvelteMap<string, CommitRead>();
  /** Commits that are asked for, or were not asked for since a name moved. */
  readonly #asking = new Map<string, Promise<CommitView | null>>();
  readonly #oldCommits = new Set<string>();
  /** Runs of commits as they were read, by `oldest..newest`: what commits hold never changes. */
  readonly #ranges = new SvelteMap<string, RangeRead>();
  readonly #askingRanges = new Set<string>();
  readonly #reads = new Map<Read, { again: boolean; done: Promise<void> }>();
  /** What a watch said while an operation ran. */
  readonly #held = new Set<RepoChange>();
  /** Stage and unstage, one after the other. */
  #staging: Promise<void> = Promise.resolve();
  #lost: ReturnType<typeof setInterval> | null = null;
  #doneTimer: ReturnType<typeof setTimeout> | null = null;
  #watchLost = false;
  readonly #deps: RepoDeps;
  /* eslint-enable svelte/prefer-svelte-reactivity */

  constructor(view: RepoView, deps: Pick<RepoDeps, 'ops' | 'storage'> & Partial<RepoDeps>) {
    this.id = view.id;
    this.view = view;
    this.#deps = {
      api: deps.api ?? gitApi,
      ops: deps.ops,
      storage: deps.storage,
      onstale: deps.onstale ?? (() => {}),
      now: deps.now ?? Date.now,
      askPublish: deps.askPublish ?? (() => {}),
    };
    this.graph = new GraphStore(view.id, { api: this.#deps.api, channel: gitChannel });
    this.find = new FindState(view.id, { api: this.#deps.api, storage: this.#deps.storage });
    this.#draft = this.#deps.storage.draft(view.key);
    this.#pushes = this.#deps.storage.pushes(view.key);
  }

  // ---- What the views show ----

  /** The branches in Solo, or hidden: the graph draws the rest, or them, faint. Find's, for the run. */
  get focus(): Focus | null {
    return this.find.focus;
  }

  set focus(next: Focus | null) {
    this.find.focus = next;
  }

  /** The changed files, with what is on its way already there. */
  readonly files = $derived.by(() => withMoves(this.detail?.files ?? [], this.#moves));
  readonly groups = $derived.by(() => groupsOf(this.files));
  /** Its head, as far as it is known. */
  readonly head = $derived(this.detail?.brief.head ?? this.view.brief?.head ?? null);
  /** Whether HEAD holds a file, by `<head>:<path>`: what a commit holds never changes. */
  readonly #inHead = new SvelteMap<string, boolean>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
  readonly #askingInHead = new Set<string>();

  /**
   * HEAD holds the file at `path` (relative to the checkout, as git spells it): it has Blame and
   * History. Undefined until it was asked for at this HEAD (`askInHead`).
   */
  inHead(path: string): boolean | undefined {
    const head = this.head;
    if (head === null) return undefined;
    // Before the first commit nothing is in it.
    if (!head.oid) return false;
    return this.#inHead.get(`${head.oid}:${path}`);
  }

  /** Asks whether HEAD holds the file, once for each HEAD; a failed ask says nothing. */
  async askInHead(path: string): Promise<void> {
    const oid = untrack(() => this.head?.oid);
    if (!oid) return;
    const key = `${oid}:${path}`;
    if (this.#inHead.has(key) || this.#askingInHead.has(key)) return;
    this.#askingInHead.add(key);
    try {
      const r = await this.#deps.api.gitInHead(this.id, path);
      if (r.status === 'ok') this.#inHead.set(key, r.data);
    } catch {
      // Not known: the guess of the status stays.
    } finally {
      this.#askingInHead.delete(key);
    }
  }

  /** What runs, failed or went well, where it was started from (its pill, its node). */
  readonly live = new RepoLive(() => ({
    running: this.running,
    failure: this.failure,
    head: {
      branch: this.head?.kind === 'branch' ? (this.head.branch ?? null) : null,
      oid: this.head?.oid ?? null,
    },
    locals: this.refs?.locals ?? [],
  }));

  /** What the strip says: one thing at a time. */
  readonly strip: StripState | null = $derived.by(() => stripOf(this));
  /** What the Git tab's card says: the strip's, and for a moment how a long operation ended. */
  readonly card: StripState | null = $derived.by(() => stripOf(this, true));

  /** An operation that holds what `what` needs runs. What only stages is waited for. */
  busy(what: OpClass): boolean {
    return this.running.some((run) => {
      if (STAGING.includes(run.op.op)) return false;
      const held = classOf(run.op);
      return held === what || held === 'both' || (what === 'both' && held !== 'refs');
    });
  }

  /** The operation of one of these kinds that runs. */
  runs(...kinds: GitOp['op'][]): RunningOp | null {
    return this.running.find((run) => kinds.includes(run.op.op)) ?? null;
  }

  // ---- Freshness ----

  /** A view shows it: until it is gone the checkout is kept fresh. Call it in an effect. */
  look(where: LookWhere): () => void {
    return untrack(() => {
      this.#looks++;
      if (where === 'tab') this.#tabs++;
      if (where === 'tree') this.#trees++;
      const less = where !== 'tree' && this.#level !== 'full';
      if (this.#dirty || less || this.#age() > FRESH_MS) void this.refresh();
      else if (where === 'tab') void this.#tabReads();
      this.#watchWhileLost();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        this.#looks--;
        if (where === 'tab') this.#tabs--;
        if (where === 'tree') this.#trees--;
        this.#watchWhileLost();
      };
    });
  }

  /** What a read asks for: a tree alone needs no counts. */
  #wanted(): RepoLevel {
    return this.#looks > this.#trees || this.#looks === 0 ? 'full' : 'files';
  }

  #age(): number {
    return this.#deps.now() - this.#readAt;
  }

  /** The refs, and the open pull requests when they were not asked for lately. */
  async #tabReads(): Promise<void> {
    const old = this.#deps.now() - this.#prsAt > PRS_MS;
    const known = this.refs !== null && !this.#refsOld;
    await Promise.all([known ? this.#followGraph() : this.#read('refs'), old ? this.#read('prs') : null]);
  }

  /** Reads everything that shows again; `all`: also what was asked for a moment ago (F5). */
  async refresh(all = false): Promise<void> {
    const reads: Promise<unknown>[] = [this.#read('detail')];
    if (this.#tabs > 0) {
      reads.push(this.#read('refs'));
      if (all || this.#deps.now() - this.#prsAt > PRS_MS) reads.push(this.#read('prs', all));
    }
    await Promise.all(reads);
  }

  /** The refs for a menu of branches. */
  async needRefs(): Promise<void> {
    await this.#read('refs');
  }

  /**
   * The refs as they are, for what acts on them outside the Git tab: read when there are none, or
   * when the names may have moved while no tab looked (what a hidden tab showed stays meanwhile).
   */
  async knownRefs(): Promise<void> {
    if (this.refs === null || this.#refsOld) await this.#read('refs');
  }

  /** The window has the focus again. */
  focused(): void {
    if (this.#looks > 0 && this.#age() > FRESH_MS) void this.refresh();
  }

  /** Something may have changed that nobody heard of. */
  missed(): void {
    this.#dirty = true;
    this.#refsOld = true;
    if (this.#looks > 0) void this.refresh();
  }

  /** What a watch says. */
  changed(what: readonly RepoChange[]): void {
    this.#watchLost = false;
    this.#watchWhileLost();
    if (this.running.length > 0) for (const c of what) this.#held.add(c);
    else this.#follow(what);
  }

  /** It is not watched any more: it is read now and then while it shows. */
  lost(): void {
    this.#watchLost = true;
    this.#watchWhileLost();
  }

  #watchWhileLost(): void {
    const on = this.#watchLost && this.#looks > 0;
    if (on === (this.#lost !== null)) return;
    if (this.#lost !== null) clearInterval(this.#lost);
    this.#lost = on ? setInterval(() => void this.#read('detail'), LOST_MS) : null;
  }

  #follow(what: readonly RepoChange[]): void {
    if (this.#looks === 0) {
      this.#dirty = true;
      if (what.some((c) => REFS.includes(c))) this.#refsOld = true;
      return;
    }
    if (what.some((c) => STATE.includes(c))) void this.#read('detail');
    if (!what.some((c) => REFS.includes(c))) return;
    if (this.#tabs > 0) void this.#read('refs');
    else this.#refsOld = true;
  }

  #read(kind: Read, fresh = false): Promise<void> {
    const running = this.#reads.get(kind);
    if (running) {
      running.again = true;
      return running.done;
    }
    const read = { again: true, done: Promise.resolve() };
    const loop = async () => {
      try {
        while (read.again) {
          read.again = false;
          if (await this.#once(kind, fresh)) read.again = true;
        }
      } finally {
        this.#reads.delete(kind);
      }
    };
    this.#reads.set(kind, read);
    read.done = loop();
    return read.done;
  }

  /** One read; true when what it read is older than what an operation said meanwhile. */
  async #once(kind: Read, fresh: boolean): Promise<boolean> {
    if (kind === 'detail') {
      this.loading = true;
      const level = this.#wanted();
      const ends = this.#ends;
      const r = await this.#ask(() => this.#deps.api.gitRepo(this.id, level));
      this.loading = false;
      // An operation ended while git was read: its answer is newer, and this read is done again.
      if (ends !== this.#ends) return true;
      if (r.status === 'ok') this.take(r.data, level);
      else if (r.error.code !== 'cancelled') this.error = r.error;
    } else if (kind === 'refs') {
      const r = await this.#ask(() => this.#deps.api.gitRefs(this.id));
      if (r.status === 'ok') {
        this.refs = r.data;
        this.#refsOld = false;
        this.refsError = null;
        // What HEAD contains and what is on a remote may be others now.
        for (const id of this.#commits.keys()) this.#oldCommits.add(id);
        if (this.selection.kind === 'commit') this.readCommit(this.selection.id);
        await this.#followGraph();
      } else if (r.error.code !== 'cancelled') {
        // The names known may be old ones (HEAD's mark where it was before a checkout): they go,
        // and the refs say why, with Try again.
        this.refs = null;
        this.refsError = r.error;
      }
    } else {
      this.prsLoading = true;
      const r = await this.#ask(() => this.#deps.api.gitPrs(this.id, fresh));
      this.prsLoading = false;
      this.#prsAt = this.#deps.now();
      if (r.status === 'ok') this.prs = r.data;
      else if (r.error.code !== 'cancelled')
        this.prs = {
          state: { kind: 'failed', message: r.error.message },
          label: this.prs?.label ?? 'pullRequests',
          hostId: null,
          items: this.prs?.items ?? [],
        };
    }
    return false;
  }

  /** A read; the core ends what it reads with the last view that looks, so who still looks asks again. */
  async #ask<T>(read: () => Promise<GitResult<T>>): Promise<GitResult<T>> {
    const once = async (): Promise<GitResult<T>> => {
      try {
        return await read();
      } catch (e) {
        return { status: 'error', error: errorOf(e) };
      }
    };
    let r = await once();
    if (r.status === 'error' && r.error.code === 'cancelled' && this.#looks > 0) r = await once();
    if (r.status === 'error' && isStale(r.error)) this.#deps.onstale();
    return r;
  }

  /**
   * The graph, when the commits it starts from are others. It starts from the stashes' commits too:
   * one made on a branch that was rebased or deleted since is drawn all the same.
   */
  async #followGraph(): Promise<void> {
    const { refs } = this;
    if (!refs || this.#tabs === 0) return;
    const head = refs.tips.find((t) => t.kind === 'head')?.oid ?? null;
    const named = tipsByCommit(refs.tips);
    const bases = refs.stashes.flatMap((s) => (s.base && !named.has(s.base) ? [s.base] : []));
    const tips = [...named.keys(), ...bases.filter((b, i) => bases.indexOf(b) === i)];
    await this.graph.follow(tips, head, refs.stashes);
  }

  /** A fresh state, read or from an operation. */
  take(detail: RepoDetail, level: RepoLevel = 'full'): void {
    const before = this.detail;
    this.detail = detail;
    this.error = null;
    this.#dirty = false;
    this.#level = level;
    this.#readAt = this.#deps.now();
    this.version++;
    this.#offer(detail);
    const { head } = detail.brief;
    const was = before?.brief.head;
    // Somebody moved HEAD and the watch has not said so yet.
    const elsewhere = was && (was.oid !== head.oid || was.branch !== head.branch);
    if (elsewhere && this.#tabs > 0) void this.#read('refs');
  }

  // ---- Commits ----

  /** A commit or a stash as it was read; null: not yet. */
  commitOf(id: string): CommitRead | null {
    return this.#commits.get(id) ?? null;
  }

  /** Reads a commit, unless it is known. Call it in an effect. */
  readCommit(id: string): void {
    untrack(() => {
      const known = this.#commits.get(id);
      if (known?.view && !this.#oldCommits.has(id)) return;
      void this.needCommit(id);
    });
  }

  async needCommit(id: string): Promise<CommitView | null> {
    const known = this.#commits.get(id);
    if (known?.view && !this.#oldCommits.has(id)) return known.view;
    let asking = this.#asking.get(id);
    if (!asking) {
      asking = this.#readCommit(id).finally(() => this.#asking.delete(id));
      this.#asking.set(id, asking);
    }
    return asking;
  }

  async #readCommit(id: string): Promise<CommitView | null> {
    const r = await this.#ask(() => this.#deps.api.gitCommitView(this.id, id));
    this.#oldCommits.delete(id);
    if (r.status === 'ok') {
      this.#commits.set(id, { view: r.data, error: null });
      for (const first of this.#commits.keys()) {
        if (this.#commits.size <= MOST_COMMITS) break;
        this.#commits.delete(first);
      }
      return r.data;
    }
    if (r.error.code !== 'cancelled') this.#commits.set(id, { view: null, error: r.error });
    return null;
  }

  /** What a run of commits changed together, as it was read; null: not yet. */
  rangeOf(oldest: string, newest: string): RangeRead | null {
    return this.#ranges.get(`${oldest}..${newest}`) ?? null;
  }

  /** Reads what a run of commits changed together, unless it is known. Call it in an effect. */
  readRange(oldest: string, newest: string): void {
    const key = `${oldest}..${newest}`;
    untrack(() => {
      if (this.#ranges.get(key)?.view || this.#askingRanges.has(key)) return;
      this.#askingRanges.add(key);
      void this.#ask(() => this.#deps.api.gitRangeView(this.id, oldest, newest))
        .then((r) => {
          if (r.status === 'ok') this.#ranges.set(key, { view: r.data, error: null });
          else if (r.error.code !== 'cancelled') this.#ranges.set(key, { view: null, error: r.error });
          for (const first of this.#ranges.keys()) {
            if (this.#ranges.size <= MOST_RANGES) break;
            this.#ranges.delete(first);
          }
        })
        .finally(() => this.#askingRanges.delete(key));
    });
  }

  // ---- The operations ----

  /** Runs an operation of the user's click. */
  async act(op: GitOp, answered?: Answered): Promise<OpResult | null> {
    // What was staged a moment ago is in the index before anything else changes it.
    if (classOf(op) !== 'net') await this.#staging;
    return this.#deps.ops.run(this, op, answered);
  }

  cancel(run: RunningOp): void {
    void this.#deps.ops.cancel(run);
  }

  begun(run: RunningOp): void {
    this.failure = null;
    this.note = null;
    this.#told(null);
    this.live.begun(run);
    this.running = [...this.running, run];
  }

  ended(run: RunningOp, result: OpResult): void {
    this.#ends++;
    // What it says is of the state it began in ("Pushed 2 commits"); one that stopped on conflicts
    // did not go well. What became of the local branch a remote one was checked out as is said
    // however fast it went.
    const before = this.detail;
    const note = result.kind === 'done' ? result.note : null;
    if (result.kind === 'done' && (run.slow || note?.kind === 'tracking') && note?.kind !== 'stopped')
      this.#told({ op: run.op, before, note });
    if (note?.kind !== 'stopped') this.live.ended(run, result);
    this.running = this.running.filter((r) => r !== run);
    const held = [...this.#held];
    const last = this.running.length === 0;
    if (last) this.#held.clear();
    if (result.kind === 'done' || result.kind === 'cancelled') {
      this.take(result.detail);
      const moved = result.kind === 'done' ? result.refsMoved : true;
      if (result.kind === 'done') this.note = result.note;
      // It stopped on conflicts: the commit panel shows them, with what is in progress over them.
      if (result.kind === 'done' && result.note?.kind === 'stopped') this.select({ kind: 'work' });
      // Its own answer is the news of the files; of the names it only says that there are some.
      if (moved || (last && held.some((c) => REFS.includes(c)))) this.#namesMoved(run.op);
    } else {
      if (result.kind === 'failed' && result.detail) this.take(result.detail);
      if (last && held.length > 0) this.#follow(held);
    }
  }

  #namesMoved(op: GitOp): void {
    if (this.#tabs > 0) void this.#read('refs');
    else this.#refsOld = true;
    const pushes = op.op === 'push' || op.op === 'forcePush' || op.op === 'branchPush';
    if ((op.op === 'fetch' || pushes) && this.#tabs > 0) void this.#read('prs', true);
  }

  failed(failure: GitFailure, op: GitOp): void {
    this.failure = { failure, op };
  }

  stale(): void {
    this.#deps.onstale();
  }

  dismissed(): void {
    this.failure = null;
  }

  /** A fetch in the background brought something: names, and the pull requests with them. */
  fetched(): void {
    this.changed(['fetch', 'refs']);
    if (this.#tabs > 0) void this.#read('prs', true);
  }

  /** The close mark of the strip or of the card. */
  dismiss(): void {
    if (this.failure) this.failure = null;
    else if (this.card?.kind === 'done') this.#told(null);
    else if (this.strip?.kind === 'submodules') this.closed = this.strip.paths.join('\n');
    else this.note = null;
  }

  /** What the card says of an operation that went well, until it goes by itself. */
  #told(done: Done | null): void {
    if (this.#doneTimer !== null) clearTimeout(this.#doneTimer);
    this.#doneTimer = done === null ? null : setTimeout(() => this.#told(null), DONE_MS);
    this.done = done;
  }

  // ---- Staging: shown at once ----

  stage(paths: readonly string[]): void {
    this.#move('staged', paths, { op: 'stage', paths: [...paths] });
  }

  unstage(paths: readonly string[]): void {
    this.#move('unstaged', paths, { op: 'unstage', paths: [...paths] });
  }

  stageAll(): void {
    this.#move(
      'staged',
      this.groups.changes.map((e) => e.path),
      { op: 'stageAll' },
    );
  }

  unstageAll(): void {
    this.#move(
      'unstaged',
      this.groups.staged.map((e) => e.path),
      { op: 'unstageAll' },
    );
  }

  #move(to: Move['to'], paths: readonly string[], op: GitOp): void {
    if (paths.length === 0) return;
    const move: Move = { to, paths };
    this.#moves = [...this.#moves, move];
    const run = async () => {
      try {
        await this.#deps.ops.run(this, op);
      } finally {
        this.#moves = this.#moves.filter((m) => m !== move);
      }
    };
    this.#staging = this.#staging.then(run, run);
  }

  // ---- The message, Amend, Skip hooks and what the commit button does ----

  get draft(): string {
    return this.#draft;
  }

  set draft(text: string) {
    this.#draft = text;
    this.#deps.storage.setDraft(this.view.key, text);
    // A new message: the button is for it at once, not for what it did a moment ago.
    if (this.sent !== null && text !== '') this.#sent(null);
  }

  get amend(): boolean {
    return this.#amend && this.canAmend;
  }

  set amend(on: boolean) {
    this.#amend = on;
    if (on && this.draft.trim() === '') {
      this.#before = this.draft;
      this.draft = this.detail?.headMessage ?? '';
    } else if (!on && this.#before !== null) {
      this.draft = this.#before;
      this.#before = null;
    }
  }

  /** The next commit runs without its hooks (`--no-verify`); a commit that went puts it off. */
  get skipHooks(): boolean {
    return this.#skipHooks;
  }

  set skipHooks(on: boolean) {
    this.#skipHooks = on;
  }

  /** The commit button pushes after the commit; kept for the checkout. */
  get pushes(): boolean {
    return this.#pushes;
  }

  set pushes(on: boolean) {
    this.#pushes = on;
    this.#deps.storage.setPushes(this.view.key, on);
  }

  get canAmend(): boolean {
    const { detail } = this;
    return detail !== null && detail.op === null && detail.brief.head.oid !== null;
  }

  /** The message git will use itself, while something is unfinished that Continue ends. */
  readonly given = $derived.by((): string | null => {
    const kind = this.detail?.op?.kind;
    if (kind === undefined || kind === 'merge' || kind === 'bisect') return null;
    return this.detail?.pendingMessage ?? '';
  });

  readonly canCommit = $derived.by(() => {
    const { detail, groups } = this;
    if (!detail || this.given !== null || this.draft.trim() === '') return false;
    if (groups.conflicts.length > 0) return false;
    return groups.staged.length > 0 || this.amend || detail.op?.kind === 'merge';
  });

  /** A merge's or a template's message, into an empty box and once. */
  #offer({ pendingMessage: text, op }: RepoDetail): void {
    if (!text) {
      this.#offered = null;
      return;
    }
    if (text === this.#offered || (op !== null && op.kind !== 'merge')) return;
    this.#offered = text;
    if (this.draft.trim() === '') this.draft = text;
  }

  /** A commit of the message; Amend and Skip hooks are for this one commit. True: it went. */
  async commit(skipHooks = this.skipHooks): Promise<boolean> {
    if (!this.canCommit) return false;
    const { draft: message, amend } = this;
    const result = await this.act({ op: 'commit', message, amend, skipHooks });
    if (result?.kind !== 'done') return false;
    if (this.draft === message) this.draft = '';
    this.#amend = false;
    this.#before = null;
    this.#skipHooks = false;
    this.select({ kind: 'work' });
    return true;
  }

  /**
   * The commit button: the commit, and where the button pushes, Push after it as the Push button
   * does (a branch with nothing upstream is made there, a replaced commit asks first); without a
   * remote, Publish opens after the commit.
   */
  async send(skipHooks = this.skipHooks): Promise<void> {
    if (!this.canCommit || this.sending !== null) return;
    const pushes = this.pushes;
    // Nothing to push to from a detached HEAD: the button says so and does nothing.
    if (pushes && this.head?.kind === 'detached') return;
    this.sending = 'commit';
    this.#sent(null);
    try {
      const before = this.detail;
      const { draft: message, amend } = this;
      if (!(await this.commit(skipHooks))) return;
      if (!pushes || this.detail?.remotes.length === 0) {
        this.#sent({ op: { op: 'commit', message, amend, skipHooks: false }, before });
        if (pushes) this.publish();
        return;
      }
      this.sending = 'push';
      const op = this.#pushOp();
      const pushed = this.detail;
      const result = await this.act(op);
      if (result?.kind === 'done') this.#sent({ op, before: pushed });
    } finally {
      this.sending = null;
    }
  }

  #pushOp(): GitOp {
    return { op: this.detail?.push?.rewritten ? 'forcePush' : 'push' };
  }

  #sent(sent: Sent | null): void {
    if (this.#sentTimer !== null) clearTimeout(this.#sentTimer);
    this.#sentTimer = sent === null ? null : setTimeout(() => this.#sent(null), SENT_MS);
    this.sent = sent;
  }

  // ---- Shorthands of the toolbar, the panel and the menus ----

  fetch(remote: string | null = null): void {
    void this.act({ op: 'fetch', remote });
  }

  pull(): void {
    void this.act({ op: 'pull' });
  }

  push(): void {
    void this.act({ op: this.detail?.push?.rewritten ? 'forcePush' : 'push' });
  }

  /** Publish: Add a remote on New repository, the push of the branch ticked. */
  publish(): void {
    this.#deps.askPublish(this);
  }

  async undo(): Promise<void> {
    const result = await this.act({ op: 'undo' });
    this.#restored = null;
    // The message of a commit that was taken back is not lost: the core reads it from that commit.
    const note = result?.kind === 'done' ? result.note : null;
    if (note?.kind === 'draft' && this.draft.trim() === '') {
      this.draft = note.message;
      this.#restored = note.message;
    }
  }

  async redo(): Promise<void> {
    const { redo } = this.detail ?? {};
    const result = await this.act({ op: 'redo' });
    // The commit is back, and the message Undo put into the box is its own again.
    if (result?.kind === 'done' && redo?.kind === 'commit' && this.draft === this.#restored) this.draft = '';
    this.#restored = null;
  }

  /** A new branch at `start` (HEAD's commit without one), checked out unless `switchTo` is false. */
  async branch(name: string, start: string | null = null, switchTo = true): Promise<boolean> {
    const result = await this.act({ op: 'branchCreate', name, start, switch: switchTo });
    return result?.kind === 'done';
  }

  switchTo(to: SwitchTarget): void {
    void this.act({ op: 'switch', to });
  }

  stash(message: string | null = null, paths: readonly string[] | null = null): void {
    void this.act({ op: 'stashPush', message, paths: paths ? [...paths] : null, staged: false });
  }

  /** The newest stash. */
  async pop(): Promise<void> {
    await this.knownRefs();
    const oid = this.refs?.stashes[0]?.oid;
    if (oid) await this.act({ op: 'stashPop', oid });
  }

  // ---- What is selected ----

  select(selection: Selection, ref: string | null = null): void {
    this.selection = selection;
    this.ref = ref;
  }

  /** Selects a commit and has the graph go there. */
  show(id: string, ref: string | null = null): void {
    this.select({ kind: 'commit', id }, ref);
    this.reveal = { id };
  }

  /** A file's diff, or its history, in place of the graph. */
  open(source: DiffSource, mode: CentreMode = 'diff'): void {
    this.centre = { source, mode };
  }

  // ---- Lines of a file ----

  /** Stages lines of a diff that was shown; `rev` says which. */
  stageLines(source: DiffSource, rev: string, picks: Picks): Promise<OpResult | null> {
    return this.act({ op: 'stageLines', source, rev, picks });
  }

  unstageLines(source: DiffSource, rev: string, picks: Picks): Promise<OpResult | null> {
    return this.act({ op: 'unstageLines', source, rev, picks });
  }

  /** Puts lines back as they were; Undo brings them again. */
  discardLines(source: DiffSource, rev: string, picks: Picks): Promise<OpResult | null> {
    return this.act({ op: 'discardLines', source, rev, picks });
  }

  /**
   * Esc: the graph again, then of several commits the one the keys are at, then the uncommitted
   * changes. False when all of them were there.
   */
  back(): boolean {
    if (this.centre) this.centre = null;
    else if (this.selection.kind === 'commits') this.select({ kind: 'commit', id: this.selection.id });
    else if (this.selection.kind !== 'work' || this.ref !== null) this.select({ kind: 'work' });
    else return false;
    return true;
  }

  /** The checkout is not listed any more. */
  stop(): void {
    this.graph.stop();
    this.find.stop();
    if (this.#lost !== null) clearInterval(this.#lost);
    this.#lost = null;
    this.#told(null);
    this.#sent(null);
  }

  /** The view of the same checkout as another list has it. */
  relist(view: RepoView): void {
    const { key } = this.view;
    this.view = view;
    if (key === view.key) return;
    this.#draft = this.#deps.storage.draft(view.key);
    this.#pushes = this.#deps.storage.pushes(view.key);
  }
}
