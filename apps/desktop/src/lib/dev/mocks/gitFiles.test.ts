import { describe, expect, it } from 'vitest';
import { MockFiles } from './gitFiles';

const person = { name: 'Sam', email: 'sam@example.invalid' };
/** Commits named by number, each before its parents. */
const graph = (rows: readonly (readonly number[])[]) =>
  rows.map((parents, i) => ({
    id: String(i).padStart(40, '0'),
    parents: parents.map((p) => String(p).padStart(40, '0')),
    author: person,
    at: 1000 - i,
    subject: `c${i}`,
  }));

describe("a file's history in the mock", () => {
  it('passes over merges that took one side and what came before the file, as git does', () => {
    // 4 merges a branch (7) that did not change the file; 11 merges two lines that both did.
    const commits = graph([
      [1],
      [4],
      [3],
      [5],
      [6, 7],
      [8],
      [8],
      [9],
      [9],
      [10],
      [11],
      [12, 13],
      [14],
      [14],
      [15],
      [16],
      [],
    ]);
    const { rows } = new MockFiles(new Set()).history('src/lib.rs', commits, null, 0);
    const got = rows.map((r) => [r.subject, r.parents.map((p) => `c${Number(p)}`), r.letter]);
    expect(got).toEqual([
      ['c0', ['c1'], 'M'],
      ['c1', ['c6'], 'M'],
      ['c6', ['c8'], 'M'],
      ['c8', ['c10'], 'M'],
      ['c10', ['c11'], 'M'],
      ['c11', ['c12', 'c13'], 'M'],
      ['c12', ['c14'], 'M'],
      ['c13', ['c14'], 'M'],
      ['c14', [], 'A'],
    ]);
    // From an older commit, what it comes after.
    const from = new MockFiles(new Set()).history('src/lib.rs', commits, commits[12]?.id ?? '', 0);
    expect(from.rows.map((r) => r.subject)).toEqual(['c12', 'c14']);
  });
});
