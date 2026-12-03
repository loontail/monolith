// One file's diff as a view keeps it: read with the whole
// file around the changes while it is small, read again whenever its checkout's state was, and kept as
// it is (scroll, picked lines, the current run of changes) while the same lines are changed. The lines a
// view acts on carry the `rev` they were read with: a diff that changed meanwhile is refused, read
// again, and the picked lines stay picked where they still are. The diffs read lately are kept
// (`KEPT_DIFFS`): a view that shows one of them again shows it at once and reads it again quietly.
// Another file or side asked for leaves the diff that shows on screen until its own is read, and
// then takes its place whole (`sourceShown` says whose it is); what the lines are acted on is that one.

import { untrack } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import type { DiffSource, FileDiff, GitApi, GitError, GitResult, OpResult, Picks } from '../api';
import { liveSource, sameSource } from '../changes';
import { errorOf } from '../errors';
import type { RepoState } from '../repo.svelte';
import { blocksOf, linesOf, type Block, type Line } from './rows';
import { carry, carryBlock, linesOfBlock, nothingPicked, picksOf } from './selection';

/** The whole file around the changes: as many lines as git takes. */
export const WHOLE = 1_000_000;
/** A diff whose text is larger is read with three lines of context only. */
export const WHOLE_BYTES = 2 * 1024 * 1024;
/** Diffs kept for a view that shows them again. */
export const KEPT_DIFFS = 24;
/** A diff whose text is larger is not kept. */
const KEPT_BYTES = 512 * 1024;

/** The diffs read lately, by their checkout and source, the oldest first. Bookkeeping, never rendered. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const kept = new Map<string, { diff: FileDiff; whole: boolean; three: boolean }>();
const keptKey = (repo: string, source: DiffSource) => `${repo}\u0000${JSON.stringify(source)}`;

/** Forgets the diffs read lately (between tests). */
export function forgetDiffs(): void {
  kept.clear();
}

/** What a view can do with lines of this source. */
export type LineActions =
  /** Discard and Stage: the work tree against the index, or a file git does not know. */
  | 'work'
  /** Unstage: the index against the last commit. */
  | 'staged'
  /** The work tree against the last commit while part of the file is staged: only the unstaged side acts. */
  | 'showUnstaged'
  | 'none';

export type LineOp = 'stage' | 'unstage' | 'discard';

export interface DiffDocDeps {
  api: GitApi;
  repo: () => RepoState | null;
  source: () => DiffSource;
  /** A hidden view reads nothing; it reads when it shows again. */
  visible: () => boolean;
}

export class DiffDoc {
  diff = $state.raw<FileDiff | null>(null);
  error = $state.raw<GitError | null>(null);
  /** It is read and has nothing to show meanwhile (LoadingState waits a moment before it shows). */
  waiting = $state(false);
  /** The diff holds the whole file: its unchanged runs fold and open. */
  whole = $state(false);
  /** The folds that are open, by id. */
  readonly open = new SvelteSet<number>();
  /** The picked lines (`Line.at`). */
  readonly picked = new SvelteSet<number>();
  /** Where a range of picks starts. */
  anchor = $state<number | null>(null);
  /** The run of changes "these lines" are when none is picked. */
  current = $state<number | null>(null);
  /** The line action that runs. */
  busy = $state<LineOp | null>(null);
  /** The source whose diff (or failure) shows; null until one was read. */
  sourceShown = $state.raw<DiffSource | null>(null);

  readonly lines: Line[] = $derived(this.diff ? linesOf(this.diff) : []);
  /** Another source is read while the diff of the one before shows. */
  readonly switching: boolean = $derived.by(() => {
    const shown = this.sourceShown;
    return this.diff !== null && shown !== null && !sameSource(shown, this.source);
  });
  readonly blocks: Block[] = $derived(blocksOf(this.lines));
  /**
   * The diff that shows: the source as the checkout's state has it now (`liveSource`). The same diff is
   * the same object while the state is read again, so what follows it (a picture's sides) stays.
   */
  readonly source: DiffSource = $derived.by(() => {
    const repo = this.#deps.repo();
    const next = liveSource(this.#deps.source(), repo?.detail ? repo.files : null);
    const last = this.#live;
    if (last && sameSource(last, next) && fromOf(last) === fromOf(next)) return last;
    this.#live = next;
    return next;
  });

  readonly #deps: DiffDocDeps;
  /** The source that showed last; never rendered. */
  #live: DiffSource | null = null;
  /** The source asked for last. */
  #asked: DiffSource | null = null;
  /** This source is too large to be read whole. */
  #three = false;
  #turn = 0;
  #reading: Promise<void> | null = null;
  #again = false;
  /** Something changed while the view was hidden. */
  #missed = false;
  /** The checkout's reads the diff followed. */
  #version = -1;

  constructor(deps: DiffDocDeps) {
    this.#deps = deps;
  }

  /** Follows the source, the checkout's reads and the view's visibility. Call it in a component. */
  follow(): void {
    $effect(() => {
      const source = this.source;
      untrack(() => this.#switch(source));
    });
    $effect(() => {
      // A read of the checkout's state (a watch, an operation, the window's focus): the file may differ.
      const version = this.#deps.repo()?.version ?? -1;
      const shown = this.#deps.visible();
      untrack(() => {
        if (version === this.#version) {
          if (shown) this.shown();
          return;
        }
        this.#version = version;
        if (shown) void this.read();
        else this.#missed = true;
      });
    });
    $effect(() => () => void this.#turn++);
  }

  /**
   * Another file or side: what shows stays until its diff is read (or was read lately), and nothing
   * of it is kept then.
   */
  #switch(source: DiffSource): void {
    if (this.#asked !== null && sameSource(this.#asked, source)) return;
    this.#asked = source;
    this.#turn++;
    this.#three = false;
    this.waiting = false;
    this.#version = this.#deps.repo()?.version ?? -1;
    this.#fromKept();
    if (this.#deps.visible()) void this.read();
    else this.#missed = true;
  }

  /** What was read of the source lately shows until it is read again. */
  #fromKept(): void {
    const repo = this.#deps.repo();
    const source = this.source;
    const known = repo ? kept.get(keptKey(repo.id, source)) : undefined;
    if (!known || this.#showing(source)) return;
    this.#three = known.three;
    this.#take(known.diff, known.whole, source);
  }

  /** Reads the diff again: one read runs, one more waits. */
  read(): Promise<void> {
    this.#fromKept();
    if (this.#reading) {
      this.#again = true;
      return this.#reading;
    }
    this.#missed = false;
    const loop = async () => {
      try {
        do {
          this.#again = false;
          await this.#once();
        } while (this.#again);
      } finally {
        this.#reading = null;
      }
    };
    this.#reading = loop();
    return this.#reading;
  }

  /** What changed on disk while it was hidden is read when it shows. */
  shown(): void {
    if (this.#missed) void this.read();
  }

  async #once(): Promise<void> {
    const repo = this.#deps.repo();
    const source = this.source;
    if (!repo) return;
    const turn = this.#turn;
    this.waiting = this.diff === null;
    try {
      let whole = !this.#three;
      let r = await this.#ask(repo.id, source, whole ? WHOLE : null);
      if (r.status === 'ok' && whole && (r.data.truncated || textBytes(r.data) > WHOLE_BYTES)) {
        this.#three = true;
        whole = false;
        r = await this.#ask(repo.id, source, null);
      }
      if (turn !== this.#turn) return;
      if (r.status === 'error') {
        if (r.error.code === 'cancelled') return;
        // Of another file the failure stands in its place; a diff read again stays through it.
        if (!this.#showing(source)) {
          this.diff = null;
          this.sourceShown = source;
        }
        this.error = r.error;
        return;
      }
      this.#take(r.data, whole, source);
      const key = keptKey(repo.id, source);
      kept.delete(key);
      if (textBytes(r.data) <= KEPT_BYTES) kept.set(key, { diff: r.data, whole, three: this.#three });
      for (const old of kept.keys()) {
        if (kept.size <= KEPT_DIFFS) break;
        kept.delete(old);
      }
    } finally {
      if (turn === this.#turn) this.waiting = false;
    }
  }

  async #ask(repo: string, source: DiffSource, context: number | null): Promise<GitResult<FileDiff>> {
    try {
      return await this.#deps.api.gitDiff(repo, source, context);
    } catch (e) {
      return { status: 'error', error: errorOf(e) };
    }
  }

  /** The diff that shows is of this source. */
  #showing(source: DiffSource): boolean {
    const shown = this.sourceShown;
    return (
      this.diff !== null && shown !== null && sameSource(shown, source) && fromOf(shown) === fromOf(source)
    );
  }

  /**
   * A new reading. Of another source it takes the place of what showed, nothing of that kept; of
   * the same source the same lines changed keep everything as it is.
   */
  #take(diff: FileDiff, whole: boolean, source: DiffSource): void {
    this.error = null;
    if (!this.#showing(source)) {
      this.diff = null;
      this.whole = false;
      this.open.clear();
      this.picked.clear();
      this.anchor = null;
      this.current = null;
    }
    this.sourceShown = source;
    const before = this.diff;
    if (before && before.rev === diff.rev && before.what === diff.what && this.whole === whole) return;
    const was = { lines: this.lines, blocks: this.blocks };
    const picked = [...this.picked];
    this.diff = diff;
    this.whole = whole;
    const now = { lines: this.lines, blocks: this.blocks };
    if (!before) {
      this.current = now.blocks.length > 0 ? 0 : null;
      return;
    }
    this.picked.clear();
    for (const at of carry(was.lines, now.lines, picked)) this.picked.add(at);
    const anchor = this.anchor === null ? [] : carry(was.lines, now.lines, [this.anchor]);
    this.anchor = anchor[0] ?? null;
    this.current = carryBlock(was, now, this.current);
  }

  // ---- What the lines are ----

  /** The lines a strip's buttons act on: the picked ones, else the current run of changes. */
  these(): number[] {
    if (this.picked.size > 0) return [...this.picked].sort((a, b) => a - b);
    const block = this.current === null ? undefined : this.blocks[this.current];
    return block ? linesOfBlock(block) : [];
  }

  picks(lines: Iterable<number> = this.these()): Picks {
    return picksOf(this.lines, lines);
  }

  /** What the view may do with lines of its source. */
  actions(): LineActions {
    const { diff } = this;
    const source = this.sourceShown ?? this.source;
    const repo = this.#deps.repo();
    if (!diff || diff.what !== 'text') return 'none';
    switch (source.kind) {
      case 'unstaged':
      case 'untracked':
        return 'work';
      case 'staged':
        return 'staged';
      case 'work': {
        const staged = repo?.files.some((e) => e.group === 'staged' && e.path === source.path) ?? false;
        return staged ? 'showUnstaged' : 'work';
      }
      default:
        return 'none';
    }
  }

  // ---- Acting on lines ----

  /** Stages, unstages or discards lines (the user's click). Refused as stale: read again. */
  async act(op: LineOp, lines: readonly number[] = this.these()): Promise<OpResult | null> {
    const repo = this.#deps.repo();
    const { diff } = this;
    if (!repo || !diff || this.busy !== null) return null;
    const picks = this.picks(lines);
    if (nothingPicked(picks)) return null;
    const source = this.sourceShown ?? this.source;
    this.busy = op;
    let result: OpResult | null;
    try {
      if (op === 'stage') result = await repo.stageLines(source, diff.rev, picks);
      else if (op === 'unstage') result = await repo.unstageLines(source, diff.rev, picks);
      else result = await repo.discardLines(source, diff.rev, picks);
    } finally {
      this.busy = null;
    }
    // Done: what was picked is gone from this side, or is not to be acted on twice.
    if (result?.kind === 'done') this.clear();
    // The lines on screen are not the ones git has now.
    if (result?.kind === 'failed' && result.failure.code === 'stale') await this.read();
    return result;
  }

  // ---- Picking ----

  clear(): boolean {
    if (this.picked.size === 0) return false;
    this.picked.clear();
    this.anchor = null;
    return true;
  }

  /** Picks one line, or the lines from the anchor to it. */
  pick(at: number, extend = false): void {
    const lines = this.lines;
    if (extend && this.anchor !== null) {
      const [from, to] = this.anchor <= at ? [this.anchor, at] : [at, this.anchor];
      this.picked.clear();
      for (let i = from; i <= to; i++) if (lines[i] && lines[i]?.kind !== 'context') this.picked.add(i);
      return;
    }
    this.anchor = at;
    this.picked.clear();
    if (lines[at] && lines[at]?.kind !== 'context') this.picked.add(at);
  }

  /** Space: a line in or out. */
  toggle(at: number): void {
    if (this.lines[at]?.kind === 'context') return;
    if (!this.picked.delete(at)) this.picked.add(at);
    this.anchor = at;
  }

  /** Ctrl+A: every line of the current run. */
  pickBlock(): void {
    const block = this.current === null ? undefined : this.blocks[this.current];
    if (!block) return;
    this.picked.clear();
    for (const at of linesOfBlock(block)) this.picked.add(at);
    this.anchor = block.from;
  }
}

/** Where a source's file came from, when it names it. */
const fromOf = (source: DiffSource): string | null => ('from' in source ? (source.from ?? null) : null);

/** How much text a diff holds. */
function textBytes(diff: FileDiff): number {
  let n = 0;
  for (const hunk of diff.hunks) for (const line of hunk.lines) n += line.text.length + 1;
  return n;
}
