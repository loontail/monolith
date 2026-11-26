// A diff of git's and a blame as the rows of a file's tab (files-editor.md 2.9, 2.10). Pure over plain
// data: text only, nothing is rendered as HTML.

import type { DiffLine } from '$lib/components/ui';
import type { BlameView, FileDiff } from '$lib/git/api';
import { i18n } from '$lib/i18n/index.svelte';

/** The rows of a unified diff; a thin line stands between pieces of the file that are apart. */
export function diffLines(diff: FileDiff): DiffLine[] {
  const out: DiffLine[] = [];
  for (const hunk of diff.hunks) {
    if (out.length > 0) out.push({ kind: 'hunk', text: '' });
    for (const { kind, old, new: now, text } of hunk.lines) out.push({ kind, old, new: now, text });
  }
  return out;
}

/** The line of the file that the n-th drawn row stands for; null: there is none. */
export function lineAt(rows: readonly DiffLine[], n: number): number | null {
  const drawn = rows.filter((row) => row.kind !== 'fold' && row.kind !== 'note');
  // A removed line is where the next one that stayed is.
  for (let i = n; i < drawn.length; i++) {
    const row = drawn[i];
    if (row && 'new' in row && row.new !== null) return row.new;
  }
  return null;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "now", "12 min", "3 h", "3 d" (to 13 days), "5 w" (to 8 weeks), "4 mo" (to 23), "2 y". */
export function shortAge(then: number, now: number): string {
  const age = Math.max(0, now - then);
  if (age < MINUTE) return i18n.t('file.age.now');
  const [key, unit] =
    age < HOUR
      ? (['file.age.minutes', MINUTE] as const)
      : age < DAY
        ? (['file.age.hours', HOUR] as const)
        : age < 14 * DAY
          ? (['file.age.days', DAY] as const)
          : age < 63 * DAY
            ? (['file.age.weeks', 7 * DAY] as const)
            : age < 730 * DAY
              ? (['file.age.months', 30.44 * DAY] as const)
              : (['file.age.years', 365.25 * DAY] as const);
  return i18n.t(key, { n: Math.max(1, Math.floor(age / unit)) });
}

export interface BlameRow {
  line: number;
  text: string;
  /** Who and when, on the first line of a run; blank on the others and on what is not committed. */
  who: string;
  /** The commit's own words, where `who` stands. */
  what: string;
}

/** The lines of a saved text with who wrote them last. */
export function blameRows(text: readonly string[], blame: BlameView, now: number): BlameRow[] {
  return text.map((line, i) => {
    const at = blame.lines[i];
    const commit = at === undefined ? undefined : blame.commits[at];
    const first = i === 0 || blame.lines[i - 1] !== at;
    const said = commit && !commit.uncommitted && first;
    return {
      line: i + 1,
      text: line,
      who: said ? `${commit.author.name.split(/\s+/u)[0] ?? ''} ${shortAge(commit.time, now)}` : '',
      what: said ? commit.summary : '',
    };
  });
}
