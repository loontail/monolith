import { describe, expect, it } from 'vitest';
import { reaches } from './reach';

/**
 * main above a merge of `side`; `old` is behind main; `deep` is a commit whose parent was not read.
 *   m2 - m1 (merge of s1) - m0 - root
 *              \ s1 - m0
 */
const COMMITS = [
  { id: 'm2', parents: ['m1'] },
  { id: 's2', parents: ['s1'] },
  { id: 'm1', parents: ['m0', 's1'] },
  { id: 's1', parents: ['m0'] },
  { id: 'm0', parents: ['root'] },
  { id: 'root', parents: [] },
  { id: 'deep', parents: ['unread'] },
];
const graph = { commits: COMMITS, indexOf: (id: string) => COMMITS.findIndex((c) => c.id === id) };

describe('one commit among the ancestors of another', () => {
  it('follows every parent, merges too', () => {
    expect(reaches(graph, 'm2', 's1')).toBe(true);
    expect(reaches(graph, 'm2', 'root')).toBe(true);
    expect(reaches(graph, 'm2', 'm2')).toBe(true);
  });

  it('says no when the commits read say so, and does not know where they end', () => {
    expect(reaches(graph, 's2', 'm1')).toBe(false);
    expect(reaches(graph, 'root', 'm0')).toBe(false);
    expect(reaches(graph, 'deep', 'm0')).toBeNull();
    expect(reaches(graph, 'never read', 'm0')).toBeNull();
    // Too far to walk.
    expect(reaches(graph, 'm2', 'nowhere', 2)).toBeNull();
  });
});

describe('in date order', () => {
  /** The rows as git gives them with --date-order; `deep`'s parent is on a page not read yet. */
  const ordered = { ...graph, ordered: true };

  it('says no where the walk passes the ancestor’s row, though older commits are not read', () => {
    expect(reaches(ordered, 'deep', 'm0')).toBe(false);
    expect(reaches(graph, 'deep', 'm0')).toBeNull();
    expect(reaches(ordered, 'm2', 's2')).toBe(false);
    expect(reaches(ordered, 'm2', 's1')).toBe(true);
  });

  it('walks from several commits at once: one of them is enough', () => {
    expect(reaches(ordered, ['s2', 'm0'], 's1')).toBe(true);
    expect(reaches(ordered, ['root', 'm0'], 's1')).toBe(false);
    // A start that was never read: nothing is known of it.
    expect(reaches(ordered, ['never read', 'm0'], 's1')).toBeNull();
    expect(reaches(ordered, ['never read', 'm2'], 's1')).toBe(true);
  });
});
