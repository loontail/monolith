import { describe, expect, it } from 'vitest';
import { headCommit, paneOf, selectionKey } from './pane';

describe('the pane of what the graph selects', () => {
  it('is Changes for the uncommitted changes, Commit details for a commit, several or a stash', () => {
    expect(paneOf({ kind: 'work' })).toBe('changes');
    expect(paneOf({ kind: 'commit', id: 'a' })).toBe('commit');
    expect(paneOf({ kind: 'commits', ids: ['a', 'b'], id: 'b', anchor: 'a' })).toBe('commit');
    expect(paneOf({ kind: 'stash', oid: 's' })).toBe('commit');
  });

  it('says a selection in a word, another for every other selection', () => {
    expect(
      [
        { kind: 'work' },
        { kind: 'commit', id: 'a' },
        { kind: 'commits', ids: ['a', 'b'], id: 'b', anchor: 'a' },
        { kind: 'commits', ids: ['a', 'c'], id: 'c', anchor: 'a' },
        { kind: 'stash', oid: 'a' },
      ].map((s) => selectionKey(s as never)),
    ).toEqual(['work', 'commit:a', 'commits:a,b', 'commits:a,c', 'stash:a']);
  });

  it("finds HEAD's commit, none before the first one or before HEAD is read", () => {
    const head = (oid: string | null, kind = 'branch') => ({ head: { kind, branch: 'main', oid } }) as never;
    expect(headCommit(head('9f31c0a'))).toBe('9f31c0a');
    expect(headCommit(head(null, 'unborn'))).toBeNull();
    expect(headCommit(head(''))).toBeNull();
    expect(headCommit({ head: null })).toBeNull();
  });
});
