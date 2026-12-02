// The words that changed in a changed line. In a run of changes, as git writes it the removed lines
// first, the first removed line is paired with the first added one, the second with the second, and
// so on; each pair is compared word by word (their longest common run of words) and what the two do
// not share is marked on each. A pair with little in common is two lines, not one changed: nothing is
// marked in it. Pure; the rows draw what this gives (components/ui/DiffRow.svelte `changed`).

/** A stretch of a line's text, from one offset to another (UTF-16, as `slice` takes them). */
export type Span = readonly [from: number, to: number];

/** The changed stretches of a pair: the removed line's and the added line's. */
export interface WordChanges {
  readonly old: readonly Span[];
  readonly new: readonly Span[];
}

/** Lines of more words are not compared: their words would cost more than they show. */
export const MOST_WORDS = 500;
/** Below this share of their text in common, two lines are not one line changed. */
export const LEAST_COMMON = 0.4;

/** A line's words: names and numbers whole, a run of spaces as one, every other character alone. */
export function wordsOf(text: string): string[] {
  return text.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];
}

/** Which words of `a` and of `b` are common to both, by the longest common subsequence. */
function common(a: readonly string[], b: readonly string[]): [boolean[], boolean[]] {
  const [n, m] = [a.length, b.length];
  const keptA = new Array<boolean>(n).fill(false);
  const keptB = new Array<boolean>(m).fill(false);
  // The same words at either end first: most changes are in the middle.
  let start = 0;
  while (start < n && start < m && a[start] === b[start]) keptA[start] = keptB[start++] = true;
  let [endA, endB] = [n, m];
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) keptA[--endA] = keptB[--endB] = true;
  const [h, w] = [endA - start, endB - start];
  if (h === 0 || w === 0) return [keptA, keptB];
  // lengths[i][j]: the common run of a[start + i ..] and b[start + j ..], one flat array.
  const width = w + 1;
  const lengths = new Uint16Array((h + 1) * width);
  for (let i = h - 1; i >= 0; i--)
    for (let j = w - 1; j >= 0; j--)
      lengths[i * width + j] =
        a[start + i] === b[start + j]
          ? (lengths[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(lengths[(i + 1) * width + j] ?? 0, lengths[i * width + j + 1] ?? 0);
  let [i, j] = [0, 0];
  while (i < h && j < w) {
    if (a[start + i] === b[start + j]) {
      keptA[start + i++] = true;
      keptB[start + j++] = true;
    } else if ((lengths[(i + 1) * width + j] ?? 0) >= (lengths[i * width + j + 1] ?? 0)) i++;
    else j++;
  }
  return [keptA, keptB];
}

/** The stretches of the words that are not kept; a space between two of them joins them. */
function spansOf(words: readonly string[], kept: readonly boolean[]): Span[] {
  const spans: [number, number][] = [];
  let at = 0;
  words.forEach((word, k) => {
    const end = at + word.length;
    if (!kept[k]) {
      const last = spans.at(-1);
      if (last && last[1] === at) last[1] = end;
      else spans.push([at, end]);
    } else if (/^\s+$/u.test(word) && !kept[k + 1] && !kept[k - 1] && k > 0 && k < words.length - 1) {
      // A space between two changed words is part of the change.
      const last = spans.at(-1);
      if (last && last[1] === at) last[1] = end;
    }
    at = end;
  });
  return spans;
}

/** The words that changed between a removed line and the added one; null: none to mark. */
export function changedWords(oldText: string, newText: string): WordChanges | null {
  if (oldText === newText) return null;
  const [a, b] = [wordsOf(oldText), wordsOf(newText)];
  if (a.length > MOST_WORDS || b.length > MOST_WORDS) return null;
  const [keptA, keptB] = common(a, b);
  const shared = a.reduce((sum, word, k) => sum + (keptA[k] && !/^\s+$/u.test(word) ? word.length : 0), 0);
  const longest = Math.max(oldText.trim().length, newText.trim().length);
  if (longest === 0 || shared / longest < LEAST_COMMON) return null;
  return { old: spansOf(a, keptA), new: spansOf(b, keptB) };
}

/** What a pairing needs of a line: whether it was removed or added, and its text. */
export interface PairLine {
  readonly kind: string;
  readonly text?: string;
}

/**
 * The pairs of a list of lines: in each run of removed lines followed by added ones, the first of each
 * with the first of the other, and so on; by the lines' places in the list.
 */
export function pairsOf(lines: readonly PairLine[]): Map<number, number> {
  const pairs = new Map<number, number>();
  let i = 0;
  while (i < lines.length) {
    if (lines[i]?.kind !== 'del') {
      i++;
      continue;
    }
    const removed: number[] = [];
    while (lines[i]?.kind === 'del') removed.push(i++);
    const added: number[] = [];
    while (lines[i]?.kind === 'add') added.push(i++);
    removed.forEach((r, k) => {
      const a = added[k];
      if (a === undefined) return;
      pairs.set(r, a);
      pairs.set(a, r);
    });
  }
  return pairs;
}

/**
 * The changed words of each line of a list, worked out as a line is asked for and then kept: a long
 * diff draws only what is seen.
 */
export class LineWords {
  readonly #lines: readonly PairLine[];
  readonly #pairs: Map<number, number>;
  readonly #known = new Map<number, readonly Span[] | null>();

  constructor(lines: readonly PairLine[]) {
    this.#lines = lines;
    this.#pairs = pairsOf(lines);
  }

  /** The changed stretches of the line at `i`; null where it has none to mark. */
  of(i: number): readonly Span[] | null {
    if (this.#known.has(i)) return this.#known.get(i) ?? null;
    const other = this.#pairs.get(i);
    const [line, pair] = [this.#lines[i], other === undefined ? undefined : this.#lines[other]];
    if (!line || !pair || other === undefined) {
      this.#known.set(i, null);
      return null;
    }
    const [removed, added] = line.kind === 'del' ? [i, other] : [other, i];
    const changes = changedWords(this.#lines[removed]?.text ?? '', this.#lines[added]?.text ?? '');
    this.#known.set(removed, changes?.old.length ? changes.old : null);
    this.#known.set(added, changes?.new.length ? changes.new : null);
    return this.#known.get(i) ?? null;
  }
}

/** A run of a line's text with its role, and whether it is part of a change. */
export interface MarkedRun {
  readonly text: string;
  readonly token: string | null;
}

/** A stretch of a line as drawn: its runs, changed or not. */
export interface Stretch {
  readonly changed: boolean;
  readonly runs: readonly MarkedRun[];
}

/**
 * A line's runs (its syntax roles; without them its text as one plain run) cut where the changed
 * stretches begin and end, in order: what a row draws, each changed stretch on its strong tint.
 */
export function stretchesOf(
  text: string,
  runs: readonly MarkedRun[] | null,
  changed: readonly Span[] | null,
): Stretch[] {
  const all = runs ?? [{ text, token: null }];
  if (!changed || changed.length === 0) return [{ changed: false, runs: all }];
  const out: { changed: boolean; runs: MarkedRun[] }[] = [];
  const add = (piece: string, token: string | null, isChanged: boolean) => {
    if (!piece) return;
    const last = out.at(-1);
    if (last && last.changed === isChanged) last.runs.push({ text: piece, token });
    else out.push({ changed: isChanged, runs: [{ text: piece, token }] });
  };
  let at = 0;
  for (const run of all) {
    const end = at + run.text.length;
    // The edges of the changed stretches within this run.
    let from = at;
    for (const [a, b] of changed) {
      if (b <= from || a >= end) continue;
      const [s, e] = [Math.max(a, from), Math.min(b, end)];
      add(run.text.slice(from - at, s - at), run.token, false);
      add(run.text.slice(s - at, e - at), run.token, true);
      from = e;
    }
    add(run.text.slice(from - at), run.token, false);
    at = end;
  }
  return out;
}
