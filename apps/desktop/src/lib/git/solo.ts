// Solo and Hide of branches in the graph, Find's Branch chip. Nothing moves and nothing is read
// again: in Solo what the picked branches do not reach is left out of what Find keeps, in Hide what
// only the hidden branches reach; the rest is kept (`keptOf`, with Find's own conditions). A branch
// is named as its row of the refs is (`local main`, `remote origin/main`); a local branch brings its
// upstream along where that stands at another commit (one pill, two tips). Find's filter starts where
// the focus says (`scopeOf`). Pure.

import type { LocalRef, Tip } from './api';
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

/**
 * A row's Solo switch pressed: out of Solo where it is in it, else added to the branches in Solo (a
 * hidden set gives way to it alone).
 */
export function soloToggled(focus: Focus | null, key: string): Focus | null {
  if (focus?.mode === 'solo' && focus.names.includes(key)) return withoutOf(focus, key);
  return soloOf(focus, key, focus?.mode === 'solo');
}

/**
 * A row's Hide switch pressed: shown again where it is hidden, else hidden with the hidden ones
 * (a Solo gives way to it alone).
 */
export function hideToggled(focus: Focus | null, key: string): Focus | null {
  if (focus?.mode === 'hide' && focus.names.includes(key)) return withoutOf(focus, key);
  return hideOf(focus, key);
}

/** How many of `rows` a focus names: its branches in a group of the refs. */
export function focusedIn(
  rows: readonly { kind: string; key: string; worktree?: { branch: string | null } }[],
  focus: Focus | null,
): number {
  if (!focus) return 0;
  return rows.filter((row) => {
    const key = focusKeyOf(row);
    return key !== null && focus.names.includes(key);
  }).length;
}

/** A name of a focus as its branch is called: `main`, `origin/main`. */
export const focusNameOf = (key: string): string => key.replace(/^(?:local|remote) /u, '');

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

/** What a focus leaves out of what Find keeps. */
export interface LeftOut {
  /** The names that are in it: those whose branch is there. */
  readonly names: readonly string[];
  /** The rows' commits (a stash as the commit it was made on) that are left out. */
  readonly rows: ReadonlySet<string>;
  /** The row of the uncommitted changes is left out. */
  readonly work: boolean;
}

/**
 * What a focus leaves out in the rows read so far; null: nothing (none, or none of its branches is
 * there any more). `head`: HEAD's commit, where the uncommitted changes stand.
 */
export function leftOutOf(
  focus: Focus | null,
  rows: FocusRows,
  tips: readonly Tip[],
  locals: readonly LocalRef[],
  head: string | null,
): LeftOut | null {
  if (!focus) return null;
  const picked = tipsOf(focus.names, tips, locals);
  if (picked.size === 0) return null;
  const seeds = [...picked.values()].flat();
  let out: (id: string) => boolean;
  let work: boolean;
  if (focus.mode === 'solo') {
    const lit = reach(rows, seeds);
    out = (id) => !lit.has(id);
    work = head === null || !seeds.includes(head);
  } else {
    const hidden = new Set(focus.names.flatMap((n) => keysOf(n, locals)));
    const others = tips.filter((t) => !hidden.has(keyOfTip(t) ?? '')).map((t) => t.oid);
    // HEAD's branch is among the tips; a detached HEAD is a tip of its own.
    const headHidden = head !== null && seeds.includes(head);
    const kept = reach(rows, headHidden || head === null ? others : [...others, head]);
    const gone = reach(rows, seeds);
    out = (id) => gone.has(id) && !kept.has(id);
    work = head !== null && out(head);
  }
  const left = new Set<string>();
  for (const commit of rows.commits) {
    const at = commit.stash ? commit.parents[0] : commit.id;
    if (at === undefined || out(at)) left.add(commit.id);
  }
  return { names: [...picked.keys()], rows: left, work };
}

/** Which rows Find keeps: of its commits and stashes, and the uncommitted changes'. */
export interface Kept {
  has(commit: { readonly id: string; readonly stash?: unknown }): boolean;
  readonly work: boolean;
}

/**
 * The rows Find keeps; null while nothing filters. Under its conditions (`lit`, the commits they
 * keep) a commit they keep that the focus does not leave out, and a stash it does not leave out
 * between kept rows (the nearest commits above and below it in `rows` kept: git's filter never
 * judges a stash, and a period keeps no hole for one), never the uncommitted changes; under a focus
 * alone every row it does not leave out.
 */
export function keptOf(lit: ReadonlySet<string> | null, out: LeftOut | null, rows?: FocusRows): Kept | null {
  if (lit) {
    const kept = (c: { readonly id: string; readonly stash?: unknown }) =>
      !c.stash && lit.has(c.id) && !(out?.rows.has(c.id) ?? false);
    /** The nearest commit that is no stash, from row `i` on the way `by`. */
    const near = (i: number, by: 1 | -1) => {
      const commits = rows?.commits ?? [];
      for (let j = i + by; j >= 0 && j < commits.length; j += by) {
        const c = commits[j];
        if (c && !c.stash) return c;
      }
      return undefined;
    };
    return {
      has: (c) => {
        if (!c.stash) return kept(c);
        const i = rows?.indexOf(c.id) ?? -1;
        if (i < 0 || (out?.rows.has(c.id) ?? false)) return false;
        const [above, below] = [near(i, -1), near(i, 1)];
        return above !== undefined && below !== undefined && kept(above) && kept(below);
      },
      work: false,
    };
  }
  if (out) return { has: (c) => !out.rows.has(c.id), work: !out.work };
  return null;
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
