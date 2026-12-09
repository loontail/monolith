// A branch's menu over the dev mocks: what brings it together with HEAD's branch names both, a
// fast-forward first where HEAD's is behind it, Merge and Rebase always; and a branch checked out in
// another worktree has that worktree's menu with its own rows in it, nothing nested.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { $, all, cleanup, settle, show } from '../ui/dom';
import TipBoxOf from './fixtures/TipMenuBox.svelte';
import RefsOf from './RefsList.svelte';

const RefsList = RefsOf as unknown as Component<Record<string, unknown>>;
const TipMenuBox = TipBoxOf as unknown as Component<Record<string, unknown>>;

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
});

async function atlas(): Promise<RepoState> {
  await installDevMocks('ref');
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const repo = view ? git.repo(view.id) : undefined;
  if (!repo) throw new Error('no atlas');
  onTestFinished(repo.look('tab'));
  await repo.refresh(true);
  await repo.needRefs();
  return repo;
}

/** Opens the menu of an element by a right click; the names of its items. */
async function menuOf(target: Element): Promise<string[]> {
  target.dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
  );
  await settle();
  return all('[role="menuitem"]').map((item) => item.textContent?.replace(/\s+/gu, ' ').trim() ?? '');
}

async function refRowMenu(repo: RepoState, key: string): Promise<string[]> {
  show(RefsList, { projectId: ATLAS, repo });
  await vi.waitFor(() => expect(document.querySelector(`[data-ref-row="${key}"]`)).not.toBeNull());
  return menuOf($(`[data-ref-row="${key}"]`));
}

describe('a branch’s menu', () => {
  it('merges it into HEAD’s branch and rebases HEAD’s onto it, naming both', async () => {
    const repo = await atlas();
    const items = await refRowMenu(repo, 'local task/usage-ring');
    expect(items).toContain('Merge task/usage-ring into main');
    expect(items).toContain('Rebase main onto task/usage-ring');
    expect(items.some((i) => i.startsWith('Fast-forward'))).toBe(false);
  });

  it('offers a fast-forward of HEAD’s branch first where it is behind, Merge and Rebase still after it', async () => {
    const repo = await atlas();
    // A branch of one's own where origin/main stands, a few commits behind main, checked out.
    const behind = repo.refs?.remotes[0]?.branches.find((b) => b.name === 'main')?.oid ?? null;
    expect(await repo.branch('older', behind)).toBe(true);
    await repo.needRefs();
    const items = await refRowMenu(repo, 'local main');
    const together = ['Fast-forward older to main', 'Merge main into older', 'Rebase older onto main'];
    const first = items.indexOf(together[0] ?? '');
    expect(first).toBeGreaterThan(-1);
    expect(items.slice(first, first + 3)).toEqual(together);
  });

  it('of a branch in another worktree is the worktree’s menu with the branch’s rows, no submenu', async () => {
    const repo = await atlas();
    const hunks = repo.refs?.worktrees.find((w) => w.branch === 'task/git-hunks');
    if (!hunks?.oid) throw new Error('no worktree of task/git-hunks');
    show(TipMenuBox, {
      projectId: ATLAS,
      repo,
      tip: { kind: 'worktree', name: 'task/git-hunks', full: 'refs/heads/task/git-hunks', oid: hunks.oid },
      at: hunks.oid,
    });
    await settle();
    const items = await menuOf($('#box'));
    for (const want of [
      'Open',
      'Solo',
      'Merge task/git-hunks into main',
      'Rebase main onto task/git-hunks',
      'New branch here',
      'Rename',
      'Copy name',
      'Copy path',
      'Remove…',
    ])
      expect(items).toContain(want);
    // Open stands for its Check out, Remove for its Delete; Solo and Hide once.
    expect(items).not.toContain('Check out');
    expect(items).not.toContain('Delete');
    expect(items.filter((i) => i === 'Solo')).toHaveLength(1);
    expect(document.querySelectorAll('[role="menu"] [aria-haspopup="menu"]')).toHaveLength(0);
  });
});
