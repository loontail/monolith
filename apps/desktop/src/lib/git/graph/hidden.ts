// The graph under Find's Only matches: only the commits it keeps, each run of the others one row
// that says how many (stashes go without being counted) and which they are, and the commits read
// after the last kept one counted apart. The kept commits are laid out anew with their nearest kept
// ancestors as parents, a line through hidden commits dashed; a run's row draws the lines that pass
// it. The line of the uncommitted changes goes to HEAD where HEAD is kept. Pure.

import { createLayout, type CellRow, type CommitLike } from './layout';

/** A kept commit, or a run of hidden ones: the commits from `from` to before `to`. */
export type ShownRow =
  | { readonly kind: 'commit'; readonly index: number }
  | { readonly kind: 'gap'; readonly count: number; readonly from: number; readonly to: number };

export interface HiddenView {
  readonly rows: readonly ShownRow[];
  /** One for each row. */
  readonly cells: readonly CellRow[];
  readonly lanes: number;
  /** The row of each kept commit. */
  readonly index: ReadonlyMap<string, number>;
  /** Commits read after the last kept one. */
  readonly after: number;
  /** Kept commits that were read. */
  readonly kept: number;
  /** The line of the uncommitted changes is drawn: there are some, and HEAD is kept. */
  readonly work: boolean;
}

/** Kept ancestors of a hidden commit, at most: enough to draw where its lines go. */
const NEAREST = 4;

/** A run's row: the lines that come into the row after it pass it straight. */
function gapCell(next: CellRow | undefined): CellRow {
  const pieces = (next?.pieces ?? [])
    .filter((p) => p.kind !== 'out')
    .map((p) => ({
      kind: 'through' as const,
      from: p.from,
      to: p.from,
      hue: p.hue,
      ...(p.dashed ? { dashed: true } : {}),
      ...(p.work ? { work: true } : {}),
    }));
  return { lane: -1, hue: 0, pieces };
}

/**
 * The rows of `commits` (newest first) that `keep` says are kept, and runs of the others; `changes`:
 * there are uncommitted changes.
 */
export function hiddenView(
  commits: readonly (CommitLike & { readonly stash?: unknown })[],
  keep: (index: number) => boolean,
  head: string | null,
  changes = false,
): HiddenView {
  const n = commits.length;
  const at = new Map(commits.map((c, i) => [c.id, i]));
  const kept = commits.map((_, i) => keep(i));
  // The nearest kept ancestors of each row, itself where it is kept: parents come after children.
  const near: (readonly string[])[] = new Array<readonly string[]>(n);
  for (let i = n - 1; i >= 0; i--) {
    const commit = commits[i];
    if (!commit) continue;
    if (kept[i]) {
      near[i] = [commit.id];
      continue;
    }
    const out: string[] = [];
    for (const parent of commit.parents) {
      const j = at.get(parent);
      for (const id of j === undefined ? [] : (near[j] ?? [])) {
        if (out.length < NEAREST && !out.includes(id)) out.push(id);
      }
    }
    near[i] = out;
  }

  const shown: CommitLike[] = [];
  const rows: ShownRow[] = [];
  let run = 0;
  let start = -1;
  commits.forEach((commit, i) => {
    if (!kept[i]) {
      if (start < 0) start = i;
      if (!commit.stash) run++;
      return;
    }
    if (run > 0) rows.push({ kind: 'gap', count: run, from: start, to: i });
    run = 0;
    start = -1;
    const parents: string[] = [];
    const through: boolean[] = [];
    for (const parent of commit.parents) {
      const j = at.get(parent);
      // One that was not read yet: its line goes on down, as on any page.
      const to = j === undefined || kept[j] ? [parent] : (near[j] ?? []);
      for (const id of to) {
        if (parents.includes(id)) continue;
        parents.push(id);
        through.push(j !== undefined && !kept[j]);
      }
    }
    shown.push({ id: commit.id, parents, through });
    rows.push({ kind: 'commit', index: i });
  });

  const headAt = head === null ? undefined : at.get(head);
  const headKept = headAt !== undefined && kept[headAt] === true;
  const layout = createLayout(headKept ? head : null, changes && headKept);
  const laid = layout.push(shown);
  const cells: CellRow[] = [];
  const index = new Map<string, number>();
  let next = 0;
  rows.forEach((row, r) => {
    if (row.kind === 'commit') {
      const commit = commits[row.index];
      if (commit) index.set(commit.id, r);
      cells.push(laid[next++] ?? { lane: 0, hue: 0, pieces: [] });
    } else cells.push(gapCell(laid[next]));
  });
  return {
    rows,
    cells,
    lanes: layout.lanes,
    index,
    after: run,
    kept: shown.length,
    work: changes && headKept,
  };
}
