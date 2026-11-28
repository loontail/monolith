// Who wrote each line of a file last: git's blame of the saved text, laid on the text the editor
// has now. The author's first word and the age stand on the first line of each run of one commit;
// lines that are not committed, or that changed since the save, have none. Pure.

import { shortAge } from '$lib/age';
import type { BlameCommit, BlameView } from './api';

/** The commit each line of the blamed text came from; null: the line is not committed yet. */
export function commitsOf(blame: BlameView): (BlameCommit | null)[] {
  return blame.lines.map((at) => {
    const commit = blame.commits[at];
    return commit && !commit.uncommitted ? commit : null;
  });
}

/** "Sam 3 d": the author's first word and how long ago. */
export function whoOf(commit: BlameCommit, now: number): string {
  const name = commit.author.name.trim().split(/\s+/u)[0] || commit.author.email;
  return `${name} ${shortAge(commit.time, now)}`;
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
