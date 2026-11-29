// Whether a commit is among another's ancestors, from the commits the graph has read: a branch that
// HEAD's branch is an ancestor of is one it can be fast-forwarded to. Pure.

/** What the walk needs of the graph's rows. */
export interface ReadCommits {
  readonly commits: readonly { readonly id: string; readonly parents: readonly string[] }[];
  indexOf(id: string): number;
}

/**
 * `ancestor` is `of` or one of its ancestors: true, false, or null when the commits read do not say
 * (the walk came to one not read yet, or went past `max` commits).
 */
export function reaches(graph: ReadCommits, of: string, ancestor: string, max = 20_000): boolean | null {
  if (of === ancestor) return true;
  const seen = new Set([of]);
  const next = [of];
  let unknown = false;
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
      next.push(parent);
    }
  }
  return unknown ? null : false;
}
