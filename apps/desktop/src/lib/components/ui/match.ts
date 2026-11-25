// A label in its matched and other parts.

export interface MatchPart {
  text: string;
  hit: boolean;
}

/** `match`: [start, end) of the parts that match, in any order; what overlaps is one part. */
export function matched(label: string, match: readonly (readonly [number, number])[]): MatchPart[] {
  const parts: MatchPart[] = [];
  let at = 0;
  const ranges = match
    .map(([from, to]) => [Math.max(0, from), Math.min(label.length, to)] as const)
    .filter(([from, to]) => to > from)
    .toSorted((a, b) => a[0] - b[0]);
  for (const [from, to] of ranges) {
    if (to <= at) continue;
    const start = Math.max(from, at);
    if (start > at) parts.push({ text: label.slice(at, start), hit: false });
    const last = parts.at(-1);
    if (last?.hit && start === at) last.text += label.slice(start, to);
    else parts.push({ text: label.slice(start, to), hit: true });
    at = to;
  }
  if (at < label.length) parts.push({ text: label.slice(at), hit: false });
  return parts;
}
