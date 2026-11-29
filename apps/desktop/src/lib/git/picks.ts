// Several commits of the graph at once. Ctrl+click takes a commit in or out, Shift+click and
// Shift+arrows take the commits from the one the selection began at; a stash and the uncommitted
// changes are never among several. And what can be done with several, as far as the graph is read,
// the branch they are on and their files together. Pure: the graph's commits in, a selection out.

import type { ChangeEntry } from './api';
import type { Selection } from './repo.svelte';

/** A commit as the graph has it. */
interface Commit {
  readonly id: string;
  readonly parents: readonly string[];
}

/** The commits a selection holds, in the graph's order. */
export function pickedOf(selection: Selection): readonly string[] {
  if (selection.kind === 'commit') return [selection.id];
  return selection.kind === 'commits' ? selection.ids : [];
}

/** None, one or several. */
function selectionOf(ids: readonly string[], id: string, anchor: string): Selection {
  const [first] = ids;
  if (first === undefined) return { kind: 'work' };
  if (ids.length === 1) return { kind: 'commit', id: first };
  return { kind: 'commits', ids, id, anchor };
}

/** Ctrl+click on `id`; `order` is a commit's row in the graph. The last one out leaves none. */
export function toggle(selection: Selection, id: string, order: (id: string) => number): Selection {
  const now = pickedOf(selection);
  if (now.includes(id)) {
    const rest = now.filter((x) => x !== id);
    const at = rest.at(-1) ?? id;
    return selectionOf(rest, at, at);
  }
  return selectionOf(
    [...now, id].sort((a, b) => order(a) - order(b)),
    id,
    id,
  );
}

/**
 * Shift+click or Shift+arrow to `to`: the commits from where the selection began, `to` the one the
 * keys go on from. `between(a, b)` is the graph's commits from one to the other, both in, in its
 * order.
 */
export function extend(
  selection: Selection,
  to: string,
  between: (a: string, b: string) => readonly string[],
): Selection {
  const anchor =
    selection.kind === 'commits' ? selection.anchor : selection.kind === 'commit' ? selection.id : to;
  const ids = between(anchor, to);
  return ids.length < 2 ? { kind: 'commit', id: to } : { kind: 'commits', ids, id: to, anchor };
}

/** What can be done with several commits. */
export interface Several {
  /** Next to each other on HEAD's own line (its first parents), none of them a merge: Squash. */
  readonly run: boolean;
  readonly merges: boolean;
  /** HEAD has none of them: they can be picked onto it. */
  readonly noneInHead: boolean;
  /** HEAD has all of them: they can be taken back. */
  readonly allInHead: boolean;
}

/**
 * What several commits are to HEAD. The graph is read newest first, so every commit between HEAD
 * and one that is read is read too.
 */
export function severalOf(commits: readonly Commit[], head: string | null, ids: readonly string[]): Several {
  const byId = new Map(commits.map((c) => [c.id, c]));
  const merges = ids.some((id) => (byId.get(id)?.parents.length ?? 0) > 1);
  const line: string[] = [];
  for (let at = byId.get(head ?? ''); at; at = byId.get(at.parents[0] ?? '')) line.push(at.id);
  const places = ids.map((id) => line.indexOf(id)).sort((a, b) => a - b);
  const [top, bottom] = [places[0] ?? -1, places.at(-1) ?? -1];
  const run = !merges && ids.length > 1 && top >= 0 && bottom - top + 1 === ids.length;
  const reached = new Set<string>();
  const next = head === null ? [] : [head];
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    if (reached.has(id)) continue;
    reached.add(id);
    next.push(...(byId.get(id)?.parents ?? []));
  }
  const held = ids.filter((id) => reached.has(id)).length;
  return { run, merges, noneInHead: held === 0, allInHead: held === ids.length };
}

/** Several commits that are one run of a line: their changes together are one diff. */
export interface Run {
  readonly oldest: string;
  readonly newest: string;
}

/**
 * The commits as one run of a line: from the newest of them down its first parents, every one of
 * them and nothing else, to the oldest (a merge among them brings its own line's changes along, as
 * its diff does). Null: they are no such run, or the graph has not read them all. Squash's run is
 * one of these, on HEAD's own line.
 */
export function runOf(commits: readonly Commit[], ids: readonly string[]): Run | null {
  const wanted = new Set(ids);
  if (wanted.size < 2) return null;
  const byId = new Map(commits.map((c) => [c.id, c]));
  // The newest is the one that is no other one's first parent.
  const below = new Set(ids.map((id) => byId.get(id)?.parents[0]));
  const tops = ids.filter((id) => !below.has(id));
  const [newest] = tops;
  if (newest === undefined || tops.length > 1) return null;
  let oldest = newest;
  let found = 0;
  for (let at = byId.get(newest); at && wanted.has(at.id); at = byId.get(at.parents[0] ?? '')) {
    oldest = at.id;
    found++;
  }
  return found === wanted.size ? { oldest, newest } : null;
}

/**
 * The branch whose own line (its first parents from its tip, `most` of them at most) has all of
 * them, the one whose tip is nearest the newest of them; null: none.
 */
export function branchOf(
  commits: readonly Commit[],
  branches: readonly { readonly name: string; readonly oid: string }[],
  ids: readonly string[],
  most = 5000,
): string | null {
  const byId = new Map(commits.map((c) => [c.id, c]));
  const wanted = new Set(ids);
  let best: { name: string; near: number } | null = null;
  for (const branch of branches) {
    let found = 0;
    let near = -1;
    let steps = 0;
    for (let at = byId.get(branch.oid); at && steps < most; at = byId.get(at.parents[0] ?? ''), steps++) {
      if (!wanted.has(at.id)) continue;
      if (near < 0) near = steps;
      if (++found === wanted.size) break;
    }
    if (found === wanted.size && (best === null || near < best.near)) best = { name: branch.name, near };
  }
  return best?.name ?? null;
}

/** A file of several commits together, and the newest of them that changed it (its diff is that one's). */
export interface Touched {
  readonly entry: ChangeEntry;
  /** The newest commit's own entry of it, and that commit. */
  readonly own: ChangeEntry;
  readonly commit: string;
}

const sum = (a: number | null, b: number | null): number | null =>
  a === null && b === null ? null : (a ?? 0) + (b ?? 0);

/**
 * The files of several commits together, given oldest first: one entry per file as it ends, its
 * letter what they did to it all told (added then changed is added, added then deleted is not
 * listed, deleted then added is changed, renamed is renamed from where it first was), its counts
 * their sums; by path.
 */
export function filesOf(
  views: readonly { readonly id: string; readonly files: readonly ChangeEntry[] }[],
): Touched[] {
  const at = new Map<string, Touched>();
  for (const view of views)
    for (const own of view.files) {
      const moved = own.letter === 'R' && own.from !== null ? at.get(own.from) : undefined;
      if (moved && own.from !== null) at.delete(own.from);
      const was = moved ?? at.get(own.path);
      if (!was) {
        at.set(own.path, { entry: own, own, commit: view.id });
        continue;
      }
      const first = was.entry.letter;
      if (first === 'A' && own.letter === 'D') {
        at.delete(own.path);
        continue;
      }
      const letter =
        own.letter === 'D'
          ? 'D'
          : first === 'A'
            ? 'A'
            : first === 'D'
              ? 'M'
              : moved || first === 'R'
                ? 'R'
                : own.letter;
      const entry: ChangeEntry = {
        ...own,
        letter,
        from: letter === 'R' ? (was.entry.from ?? own.from) : letter === 'A' ? null : own.from,
        added: sum(was.entry.added, own.added),
        removed: sum(was.entry.removed, own.removed),
        binary: was.entry.binary || own.binary,
      };
      at.set(own.path, { entry, own, commit: view.id });
    }
  return [...at.values()].sort((a, b) =>
    a.entry.path < b.entry.path ? -1 : a.entry.path > b.entry.path ? 1 : 0,
  );
}
