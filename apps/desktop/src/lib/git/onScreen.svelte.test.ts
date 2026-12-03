// The checkout a view shows when another is picked: the one before until the other's first reads
// are here; at once where none showed before, or none is asked for.

import { flushSync } from 'svelte';
import { describe, expect, it } from 'vitest';
import { OnScreen } from './onScreen.svelte';
import type { RepoState } from './repo.svelte';

/** A checkout as far as its first reads go. */
function checkout(name: string) {
  const state = $state({
    name,
    detail: null as object | null,
    error: null as object | null,
    refs: null as object | null,
    refsError: null as object | null,
    graph: { state: 'empty' as 'empty' | 'loading' | 'ready' | 'failed' },
  });
  const read = () => {
    state.detail = {};
    state.refs = {};
    state.graph.state = 'ready';
  };
  return { repo: state as unknown as RepoState, state, read };
}

describe('the checkout on screen', () => {
  it('is the one asked for at once where none showed, with its own waits', () => {
    const a = checkout('a');
    const asked = $state<{ repo: RepoState | null }>({ repo: null });
    const shown = new OnScreen(() => asked.repo, 'tab');
    expect(shown.repo).toBeNull();
    asked.repo = a.repo;
    flushSync();
    expect([shown.repo, shown.switching]).toEqual([a.repo, false]);
  });

  it('stays the one before until the other’s state, names and first commits are read', () => {
    const [a, b] = [checkout('a'), checkout('b')];
    a.read();
    const asked = $state<{ repo: RepoState | null }>({ repo: a.repo });
    const shown = new OnScreen(() => asked.repo, 'tab');
    expect(shown.repo).toBe(a.repo);
    asked.repo = b.repo;
    flushSync();
    expect([shown.repo, shown.switching]).toEqual([a.repo, true]);
    b.state.detail = {};
    b.state.refs = {};
    b.state.graph.state = 'loading';
    flushSync();
    expect(shown.repo).toBe(a.repo);
    b.state.graph.state = 'ready';
    flushSync();
    expect([shown.repo, shown.switching]).toEqual([b.repo, false]);
    // Back to one read before: at once; and none at all, at once.
    asked.repo = a.repo;
    flushSync();
    expect(shown.repo).toBe(a.repo);
    asked.repo = null;
    flushSync();
    expect(shown.repo).toBeNull();
  });

  it('in the panel waits for the state alone, and a failure stands for it', () => {
    const [a, b] = [checkout('a'), checkout('b')];
    a.read();
    const asked = $state<{ repo: RepoState | null }>({ repo: a.repo });
    const shown = new OnScreen(() => asked.repo, 'panel');
    expect(shown.repo).toBe(a.repo);
    asked.repo = b.repo;
    flushSync();
    expect(shown.repo).toBe(a.repo);
    b.state.error = {};
    flushSync();
    expect(shown.repo).toBe(b.repo);
  });
});
