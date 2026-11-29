// Several commits of the graph at once. Ctrl+click takes a commit in or out, Shift+click and
// Shift+arrows take the commits from the one the selection began at; a stash and the uncommitted
// changes are never among several. And what can be done with several, as far as the graph is read.
// Pure: the graph's commits in, a selection out.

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
