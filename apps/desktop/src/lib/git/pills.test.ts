// The refs of a commit in the graph: what each is drawn as, in the colours of design-system.md 2.3.

import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import CommitGraph from '$lib/components/git/CommitGraph.svelte';
import type { Commit, GitRef } from './compat';
import { layoutGraph, type GraphItem } from './graph';
import { refsByCommit } from './model';

const commit: Commit = { id: 'a'.repeat(40), parents: [], author: 'Ada', time: 1, subject: 'Start' };
const ref = (short: string, more: Partial<GitRef> = {}): GitRef => ({
  name: `refs/heads/${short}`,
  short,
  kind: 'branch',
  commit: commit.id,
  head: false,
  upstream: null,
  ahead: 0,
  behind: 0,
  gone: false,
  worktree: null,
  ...more,
});

/** The pills of one commit: kind and classes by name. */
function pills(...refs: GitRef[]) {
  const { rows } = layoutGraph([commit]);
  const items = [{ id: commit.id, commit, row: rows[0] }] as GraphItem[];
  const { body } = render(CommitGraph, {
    props: {
      items,
      lanes: 1,
      refs: refsByCommit(refs),
      head: commit.id,
      selected: null,
      onselect: () => {},
      working: 'Uncommitted changes',
    },
  });
  return [
    ...body.matchAll(/<span class="([^"]*)" title="([^"]*)" data-git-ref="([^"]*)" data-git-pill="([^"]*)"/g),
  ].map(([, classes, title, name, kind]) => ({ classes: (classes ?? '').split(' '), title, name, kind }));
}

describe('ref pills', () => {
  it('a branch another worktree has checked out is the worktree colour, with its folder named', () => {
    const [pill] = pills(ref('wt/agent-1', { worktree: 'C:/dh/agent-1' }));
    expect(pill?.kind).toBe('worktree');
    expect(pill?.classes).toEqual(expect.arrayContaining(['bg-ref-worktree', 'text-on-ref']));
    expect(pill?.title).toContain('agent-1');
  });

  it('HEAD stays HEAD in its own checkout, whatever worktree it is in', () => {
    const [pill] = pills(ref('main', { head: true, worktree: 'C:/src/monolith' }));
    expect(pill?.kind).toBe('head');
    expect(pill?.classes).toContain('bg-ref-head');
  });

  it('branches, remotes and tags keep their looks', () => {
    const shown = pills(
      ref('topic'),
      ref('origin/topic', { kind: 'remote', name: 'refs/remotes/origin/topic' }),
      ref('v1.0', { kind: 'tag', name: 'refs/tags/v1.0' }),
    );
    expect(Object.fromEntries(shown.map((p) => [p.name, p.kind]))).toEqual({
      topic: 'local',
      'origin/topic': 'remote',
      'v1.0': 'tag',
    });
    expect(shown.find((p) => p.name === 'topic')?.classes).toContain('bg-ref-local');
  });
});
