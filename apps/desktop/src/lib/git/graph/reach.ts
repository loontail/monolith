// Whether a commit is among another's ancestors, from the commits the graph has read: a branch that
// HEAD's branch is an ancestor of is one it can be fast-forwarded to; a commit HEAD contains is one
// Revert takes back; one a remote branch contains is on its host. Pure.

/** What the walk needs of the graph's rows. */
export interface ReadCommits {
  readonly commits: readonly { readonly id: string; readonly parents: readonly string[] }[];
  indexOf(id: string): number;
  /**
   * The rows stand in git's date order: no commit before all of its children. A commit below
   * another (or not read yet) is then never among its descendants, and the walk stops there.
   */
  readonly ordered?: boolean;
}

/**
 * `ancestor` is `of` (one of `of`) or one of its ancestors: true, false, or null when the commits
 * read do not say (the walk came to one not read yet, or went past `max` commits).
 */
export function reaches(
  graph: ReadCommits,
  of: string | readonly string[],
  ancestor: string,
  max = 20_000,
): boolean | null {
  const starts = typeof of === 'string' ? [of] : of;
  if (starts.includes(ancestor)) return true;
  const at = graph.ordered ? graph.indexOf(ancestor) : -1;
  /** In date order nothing under the ancestor's row, or not read, reaches it. */
  const below = (id: string) => {
    if (at < 0) return false;
    const index = graph.indexOf(id);
    return index < 0 || index > at;
  };
  const seen = new Set<string>();
  const next: string[] = [];
  let unknown = false;
  for (const start of starts) {
    if (seen.has(start)) continue;
    seen.add(start);
    // A start that was never read says nothing, though it is not under the ancestor.
    if (graph.indexOf(start) < 0) unknown = true;
    else if (!below(start)) next.push(start);
  }
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    const commit = graph.commits[graph.indexOf(id)];
    if (!commit) {
      unknown = true;
      continue;
    }
    for (const parent of commit.parents) {
      if (parent === ancestor) return true;
      if (seen.has(parent)) continue;
      if (seen.size >= max) return null;
      seen.add(parent);
      if (!below(parent)) next.push(parent);
    }
  }
  return unknown ? null : false;
}
