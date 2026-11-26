// A file's diff and blame as the rows of its tab.

import { describe, expect, it } from 'vitest';
import type { BlameView, FileDiff } from '$lib/git/api';
import { fileDiff } from '$lib/git/fake';
import { blameRows, diffLines, lineAt, shortAge } from './diffLines';

const line = (kind: 'context' | 'add' | 'del', old: number | null, now: number | null, text: string) => ({
  kind,
  old,
  new: now,
  text,
  noNewline: false,
});

const DIFF: FileDiff = fileDiff({
  hunks: [
    {
      oldStart: 1,
      newStart: 1,
      section: '',
      lines: [line('context', 1, 1, 'a'), line('del', 2, null, 'b'), line('add', null, 2, 'B')],
    },
    {
      oldStart: 40,
      newStart: 40,
      section: 'fn x',
      lines: [line('context', 40, 40, 'x'), line('add', null, 41, 'y')],
    },
  ],
});

describe('a diff', () => {
  it('is its lines as drawn, with a thin line between pieces that are apart', () => {
    expect(diffLines(DIFF)).toEqual([
      { kind: 'context', old: 1, new: 1, text: 'a' },
      { kind: 'del', old: 2, new: null, text: 'b' },
      { kind: 'add', old: null, new: 2, text: 'B' },
      { kind: 'hunk', text: '' },
      { kind: 'context', old: 40, new: 40, text: 'x' },
      { kind: 'add', old: null, new: 41, text: 'y' },
    ]);
    expect(diffLines(fileDiff({ hunks: [] }))).toEqual([]);
  });

  it('opens a row at its line of the file; a removed one where the text goes on', () => {
    const rows = diffLines(DIFF);
    expect([0, 1, 2, 3, 4].map((n) => lineAt(rows, n))).toEqual([1, 2, 2, 40, 40]);
    expect(lineAt([{ kind: 'del', old: 9, new: null, text: '' }], 0)).toBeNull();
  });
});

describe('an age', () => {
  const now = Date.UTC(2026, 10, 25);
  const ago = (ms: number) => shortAge(now - ms, now);
  const MIN = 60_000;
  const DAY = 24 * 60 * MIN;

  it('is said as short as the Git area says it', () => {
    expect([ago(30_000), ago(12 * MIN), ago(3 * 60 * MIN), ago(3 * DAY), ago(13 * DAY)]).toEqual([
      'now',
      '12 min',
      '3 h',
      '3 d',
      '13 d',
    ]);
    expect([ago(5 * 7 * DAY), ago(4 * 30.5 * DAY), ago(800 * DAY), ago(-5 * MIN)]).toEqual([
      '5 w',
      '4 mo',
      '2 y',
      'now',
    ]);
  });
});

describe('a blame', () => {
  const now = Date.UTC(2026, 10, 25);
  const commit = (id: string, name: string, days: number, uncommitted = false) => ({
    id,
    author: { name, email: '' },
    time: now - days * 86_400_000,
    summary: `${name}'s change`,
    uncommitted,
  });
  const BLAME: BlameView = {
    commits: [commit('a', 'Sam Rivers', 3), commit('b', 'Lee', 12), commit('0', 'You', 0, true)],
    lines: [0, 0, 1, 2, 2, 0],
    truncated: false,
  };

  it('names the author and the age on the first line of a run, not on what is not committed', () => {
    const rows = blameRows(['l1', 'l2', 'l3', 'l4', 'l5', 'l6'], BLAME, now);
    expect(rows.map((r) => r.who)).toEqual(['Sam 3 d', '', 'Lee 12 d', '', '', 'Sam 3 d']);
    expect(rows.map((r) => r.line)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(rows[0]?.what).toBe("Sam Rivers's change");
  });

  it('leaves a line it has nothing of blank', () => {
    const rows = blameRows(['a', 'b'], { commits: [], lines: [], truncated: false }, now);
    expect(rows.map((r) => [r.who, r.text])).toEqual([
      ['', 'a'],
      ['', 'b'],
    ]);
  });
});
