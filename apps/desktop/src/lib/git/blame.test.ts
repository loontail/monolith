import { describe, expect, it } from 'vitest';
import type { BlameCommit } from './api';
import { commitsOf, gitLinesOf, keptLines, whoOf } from './blame';

const DAY = 86_400_000;
const commit = (id: string, name: string, days: number, uncommitted = false): BlameCommit => ({
  id: id.repeat(40),
  author: { name, email: `${name.toLowerCase().replace(/\s/gu, '')}@example.invalid` },
  time: 1_000 * DAY - days * DAY,
  summary: name,
  uncommitted,
});

describe('Blame of a text (2.7)', () => {
  it('gives each line its commit, none to lines not committed, and says who briefly', () => {
    const view = {
      commits: [commit('a', 'Sam Reed', 3), commit('b', 'Kim', 40), commit('0', '', 0, true)],
      lines: [0, 0, 1, 0, 2, 2],
      truncated: false,
    };
    expect(commitsOf(view).map((c) => c?.summary ?? null)).toEqual([
      'Sam Reed',
      'Sam Reed',
      'Kim',
      'Sam Reed',
      null,
      null,
    ]);
    expect(whoOf(view.commits[0] as BlameCommit, 1_000 * DAY)).toBe('Sam 3 d');
    expect(whoOf(view.commits[1] as BlameCommit, 1_000 * DAY)).toBe('Kim 5 w');
  });

  it('counts lines as git does: the end of the last one starts none, an empty text has none', () => {
    // "a\nb\n" is three lines to the editor, the last one empty.
    expect(gitLinesOf(3, '', [true, true])).toEqual([0, 1, -1]);
    expect(gitLinesOf(2, 'b', [true])).toEqual([0, 1]);
    expect(gitLinesOf(1, '', [])).toEqual([-1]);
    // A lone `\r` ends the editor's line, not git's: "a\rb\nc\r" is two lines to git.
    expect(gitLinesOf(4, '', [false, true, false])).toEqual([0, 0, 1, 1]);
    expect(gitLinesOf(3, '', [false, true])).toEqual([0, 0, -1]);
  });

  it('keeps the lines an edit did not touch where they are now', () => {
    const saved = ['a', 'b', 'c', 'd', 'e'];
    expect(keptLines(saved, saved)).toEqual([1, 2, 3, 4, 5]);
    // Two lines typed after the second, one line changed.
    expect(keptLines(saved, ['a', 'b', 'x', 'y', 'c', 'd', 'e'])).toEqual([1, 2, 5, 6, 7]);
    expect(keptLines(saved, ['a', 'b', 'C', 'd', 'e'])).toEqual([1, 2, null, 4, 5]);
    // A line removed, and two changes far apart that kept the count.
    expect(keptLines(saved, ['a', 'c', 'd', 'e'])).toEqual([1, null, 2, 3, 4]);
    expect(keptLines(saved, ['A', 'b', 'c', 'd', 'E'])).toEqual([null, 2, 3, 4, null]);
    expect(keptLines(['a', 'a'], ['a'])).toEqual([1, null]);
  });
});
