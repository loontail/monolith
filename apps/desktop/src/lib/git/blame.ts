// Who wrote each line of a file last: git's blame of the saved text, laid on the text the editor
// has now. Every committed line has a bar as strong as its change is new among the file's; the
// author's picture, first word and the age stand on the first line of each run of one commit. Lines
// that are not committed, or that changed since the save, have neither. Pure.

import type { BlameCommit, BlameView } from './api';

/** The commit each line of the blamed text came from; null: the line is not committed yet. */
export function commitsOf(blame: BlameView): (BlameCommit | null)[] {
  return blame.lines.map((at) => {
    const commit = blame.commits[at];
    return commit && !commit.uncommitted ? commit : null;
  });
}

/** "Sam": the author's first word, the e-mail where git has no name. */
export function nameOf(commit: BlameCommit): string {
  return commit.author.name.trim().split(/\s+/u)[0] || commit.author.email;
}

/**
 * The steps of a line's bar, from the file's newest change to its oldest: each has its colour,
 * `--blame-heat-<step>` (styles/tokens.css), less of `--blame-heat` over `--line` each.
 */
export const HEAT_STEPS = 5;

/**
 * Each commit's step (by its id) among the commits of one text, by when it was made: the newest is
 * 0, the oldest the last step, the others spread between them by their place in that order; commits
 * of one moment share a step. Every file has its newest and its oldest change apart, however old.
 */
export function heatsOf(commits: readonly BlameCommit[]): Map<string, number> {
  const times = [...new Set(commits.map((c) => c.time))].sort((a, b) => b - a);
  const place = new Map(times.map((time, i) => [time, i]));
  const last = HEAT_STEPS - 1;
  const heats = new Map<string, number>();
  for (const commit of commits) {
    const at = place.get(commit.time) ?? 0;
    heats.set(commit.id, times.length < 2 ? 0 : Math.round((at * last) / (times.length - 1)));
  }
  return heats;
}

/**
 * The line of git's each line of the editor's text is part of, 0-based, in a text of `lines` lines
 * whose last one is `last`; `ends[i]`: the break after editor line `i + 1` ends git's line too. Git
 * ends a line at `\n` only, where the editor also ends one at a lone `\r`. -1: the empty line after
 * the text's last break, which git does not count (an empty text has none).
 */
export function gitLinesOf(lines: number, last: string, ends: readonly boolean[]): number[] {
  const out: number[] = [];
  let at = 0;
  for (let i = 0; i < lines; i++) {
    out.push(at);
    if (ends[i]) at++;
  }
  if (last === '' && (lines === 1 || ends[lines - 2])) out[lines - 1] = -1;
  return out;
}

/**
 * Where each line of `before` (the saved text) stands in `after` (the text now), 1-based; null: it
 * was changed or removed. The lines before the first change and after the last one keep their
 * place; between them only a change that kept the number of lines keeps the ones it did not touch.
 */
export function keptLines(before: readonly string[], after: readonly string[]): (number | null)[] {
  const out: (number | null)[] = before.map(() => null);
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) {
    out[start] = start + 1;
    start++;
  }
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    out[before.length - 1 - end] = after.length - end;
    end++;
  }
  if (before.length === after.length)
    for (let i = start; i < before.length - end; i++) if (before[i] === after[i]) out[i] = i + 1;
  return out;
}
