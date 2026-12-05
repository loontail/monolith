import { describe, expect, it } from 'vitest';
import { headCommit, paneOf } from './pane';

describe('the pane of what the graph selects', () => {
  it('is Changes for the uncommitted changes, Commit details for a commit, several or a stash', () => {
    expect(paneOf({ kind: 'work' })).toBe('changes');
    expect(paneOf({ kind: 'commit', id: 'a' })).toBe('commit');
    expect(paneOf({ kind: 'commits', ids: ['a', 'b'], id: 'b', anchor: 'a' })).toBe('commit');
    expect(paneOf({ kind: 'stash', oid: 's' })).toBe('commit');
  });

  it("finds HEAD's commit, none before the first one or before HEAD is read", () => {
    const head = (oid: string | null, kind = 'branch') => ({ head: { kind, branch: 'main', oid } }) as never;
    expect(headCommit(head('9f31c0a'))).toBe('9f31c0a');
    expect(headCommit(head(null, 'unborn'))).toBeNull();
    expect(headCommit(head(''))).toBeNull();
    expect(headCommit({ head: null })).toBeNull();
  });
});
