// Solo and Hide of branches in the graph. Nothing moves and nothing is read again: in Solo what the
// picked branches do not reach is drawn faint, in Hide what only the hidden branches reach; a lit
// branch's line stays lit through the faint rows of others. A branch is named as its row of the
// refs is (`local main`, `remote origin/main`); a local branch brings its upstream along where that
// stands at another commit (one pill, two tips). The faint rows' lines are found the same way for
// Find (`faintOf`), whose faint rows are faint whole, and whose filter starts where the focus says
// (`scopeOf`). Pure.

import type { LocalRef, Tip } from './api';
import type { CellRow, Piece } from './graph/layout';
import { keyOfTip, localKey } from './refs';

export interface Focus {
  readonly mode: 'solo' | 'hide';
  /** The branches, by their rows' keys, in the order they were picked. */
  readonly names: readonly string[];
}

/** The branch a row of the refs stands for in Solo and Hide; null: none (a tag, a stash …). */
export function focusKeyOf(row: {
  kind: string;
  key: string;
  worktree?: { branch: string | null };
}): string | null {
  if (row.kind === 'local' || row.kind === 'remote') return row.key;
  if (row.kind === 'worktree' && row.worktree?.branch) return localKey(row.worktree.branch);
  return null;
}

/** Solo of a branch: it alone, or with those in Solo already (`add`). */
export function soloOf(focus: Focus | null, key: string, add: boolean): Focus {
  if (add && focus?.mode === 'solo')
    return focus.names.includes(key) ? focus : { ...focus, names: [...focus.names, key] };
  return { mode: 'solo', names: [key] };
}

/** A branch hidden, with those hidden already. */
export function hideOf(focus: Focus | null, key: string): Focus {
  if (focus?.mode === 'hide')
    return focus.names.includes(key) ? focus : { ...focus, names: [...focus.names, key] };
  return { mode: 'hide', names: [key] };
}

/** A branch out of Solo, or shown again; null when none is left. */
export function withoutOf(focus: Focus | null, key: string): Focus | null {
  if (!focus) return null;
  const names = focus.names.filter((n) => n !== key);
  return names.length > 0 ? { ...focus, names } : null;
}

/** The keys a name stands for: a local branch's own and its upstream's. */
function keysOf(name: string, locals: readonly LocalRef[]): string[] {
  if (!name.startsWith('local ')) return [name];
  const branch = locals.find((b) => localKey(b.name) === name);
  return branch?.upstream && !branch.gone ? [name, `remote ${branch.upstream}`] : [name];
}

/** The commits the names stand at; a name whose branch is gone has none. */
export function tipsOf(
  names: readonly string[],
  tips: readonly Tip[],
  locals: readonly LocalRef[],
): Map<string, string[]> {
  const at = new Map<string, string[]>();
  for (const name of names) {
    const keys = keysOf(name, locals);
    const oids = [...new Set(tips.filter((t) => keys.includes(keyOfTip(t) ?? '')).map((t) => t.oid))];
    if (oids.length > 0) at.set(name, oids);
  }
  return at;
}

/** What the walk needs of the graph's rows. */
export interface FocusRows {
  readonly commits: readonly {
    readonly id: string;
    readonly parents: readonly string[];
    readonly stash?: unknown;
  }[];
  readonly cells: readonly CellRow[];
  indexOf(id: string): number;
}

/** The commits that were read and are `from` or reached from it, parent after parent. */
function reach(rows: FocusRows, from: Iterable<string>): Set<string> {
  const seen = new Set<string>();
  const next: string[] = [];
  for (const id of from) {
    if (seen.has(id)) continue;
    seen.add(id);
    next.push(id);
  }
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    const commit = rows.commits[rows.indexOf(id)];
    for (const parent of commit?.parents ?? []) {
      if (seen.has(parent)) continue;
      seen.add(parent);
      next.push(parent);
    }
  }
  return seen;
}

/** What is drawn faint. */
export interface Dimmed {
  /** The names that are in it: those whose branch is there. */
  readonly names: readonly string[];
  /** The rows' commits (a stash as the commit it was made on) that are faint. */
  readonly rows: ReadonlySet<string>;
  /** The row of the uncommitted changes is faint. */
  readonly work: boolean;
  /** The pieces of lines that are faint: those of a line from a faint commit. */
  readonly pieces: ReadonlySet<Piece>;
}

/**
 * What a focus makes faint in the rows read so far; null: nothing (none, or none of its branches is
 * there any more). `head`: HEAD's commit, where the uncommitted changes stand.
 */
export function dimmedOf(
  focus: Focus | null,
  rows: FocusRows,
  tips: readonly Tip[],
  locals: readonly LocalRef[],
  head: string | null,
): Dimmed | null {
  if (!focus) return null;
  const picked = tipsOf(focus.names, tips, locals);
  if (picked.size === 0) return null;
  const seeds = [...picked.values()].flat();
  let faint: (id: string) => boolean;
  let work: boolean;
  if (focus.mode === 'solo') {
    const lit = reach(rows, seeds);
    faint = (id) => !lit.has(id);
    work = head === null || !seeds.includes(head);
  } else {
    const hidden = new Set(focus.names.flatMap((n) => keysOf(n, locals)));
    const others = tips.filter((t) => !hidden.has(keyOfTip(t) ?? '')).map((t) => t.oid);
    // HEAD's branch is among the tips; a detached HEAD is a tip of its own.
    const headHidden = head !== null && seeds.includes(head);
    const kept = reach(rows, headHidden || head === null ? others : [...others, head]);
    const gone = reach(rows, seeds);
    faint = (id) => gone.has(id) && !kept.has(id);
    work = head !== null && faint(head);
  }
  const base = (c: FocusRows['commits'][number]) => (c.stash ? c.parents[0] : c.id);
  const off = faintOf(
    rows,
    (c) => {
      const at = base(c);
      return at === undefined ? true : faint(at);
    },
    work,
    head,
  );
  return { names: [...picked.keys()], rows: off.rows, work, pieces: off.pieces };
}

/**
 * The rows `faint` says are faint (by their commit), and the pieces of the lines from them; `work`:
 * the row of the uncommitted changes is faint, `head` the commit its line goes to. `whole`: a faint
 * row's every piece is faint, the lines from lit commits that pass it or end in it too; a lit row
 * draws them as ever.
 */
export function faintOf(
  rows: FocusRows,
  faint: (commit: FocusRows['commits'][number]) => boolean,
  work: boolean,
  head: string | null,
  whole = false,
): { rows: Set<string>; pieces: Set<Piece> } {
  const dim = new Set<string>();
  const pieces = new Set<Piece>();
  /** Whether the line in each lane comes from a faint commit: lane 0 from the changes to HEAD. */
  let lanes: boolean[] = head === null ? [] : [work];
  rows.commits.forEach((commit, i) => {
    const off = faint(commit);
    if (off) dim.add(commit.id);
    const next: boolean[] = [];
    for (const piece of rows.cells[i]?.pieces ?? []) {
      const own = piece.kind === 'out' ? off : (lanes[piece.from] ?? off);
      if (own || (whole && off)) pieces.add(piece);
      // A line that joins another on its way to the same parent: lit where either is.
      if (piece.kind !== 'into') next[piece.to] = (next[piece.to] ?? true) && own;
    }
    lanes = next;
  });
  return { rows: dim, pieces };
}

/**
 * The commits a filter of Find starts from under a focus: those of the branches in Solo, or every
 * name's but the hidden ones' (HEAD's too, unless it is one of them); all names' without one.
 */
export function scopeOf(
  focus: Focus | null,
  tips: readonly Tip[],
  locals: readonly LocalRef[],
  head: string | null,
): string[] {
  const all = () => [...new Set(tips.map((t) => t.oid))];
  if (!focus) return all();
  const picked = tipsOf(focus.names, tips, locals);
  if (picked.size === 0) return all();
  const seeds = [...new Set([...picked.values()].flat())];
  if (focus.mode === 'solo') return seeds;
  const hidden = new Set(focus.names.flatMap((n) => keysOf(n, locals)));
  const others = tips.filter((t) => !hidden.has(keyOfTip(t) ?? '')).map((t) => t.oid);
  const headHidden = head !== null && seeds.includes(head);
  return [...new Set(headHidden || head === null ? others : [...others, head])];
}
