// The file outline as quick open shows it (W4-05); the editor chunk builds it
// (`editor/outline.ts`), so this stays in the main chunk without CodeMirror.

export interface OutlineItem {
  name: string;
  /** 1-based. */
  line: number;
  depth: number;
}

/** The items whose name holds the query's characters in order, exact runs first. */
export function filterOutline(items: readonly OutlineItem[], query: string): OutlineItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...items];
  const rank = (name: string): number => {
    const low = name.toLowerCase();
    if (low.startsWith(q)) return 0;
    if (low.includes(q)) return 1;
    let at = 0;
    for (const c of q) {
      at = low.indexOf(c, at) + 1;
      if (at === 0) return -1;
    }
    return 2;
  };
  return items
    .map((item) => ({ item, rank: rank(item.name) }))
    .filter((x) => x.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.item.line - b.item.line)
    .map((x) => x.item);
}
