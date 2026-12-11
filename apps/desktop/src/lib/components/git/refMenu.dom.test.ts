// A branch's menu over the dev mocks: what brings it together with HEAD's branch names both, a
// fast-forward first where HEAD's is behind it, Merge and Rebase always; and a branch checked out in
// another worktree has that worktree's menu with its own rows in it, nothing nested. A commit's menu
// is grouped as GitKraken's, and a row that cannot apply stays, off, with its reason, decided as the
// menu opens: nothing changes under the pointer when the commit's read comes back.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { $, all, cleanup, settle, show } from '@monolith/design-system/dom';
import CommitBoxOf from './fixtures/CommitMenuBox.svelte';
import TipBoxOf from './fixtures/TipMenuBox.svelte';
import RefsOf from './RefsList.svelte';

const RefsList = RefsOf as unknown as Component<Record<string, unknown>>;
const CommitMenuBox = CommitBoxOf as unknown as Component<Record<string, unknown>>;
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

  it('starts with what brings it together with HEAD’s branch, then going there, then its commit', async () => {
    const repo = await atlas();
    const items = await refRowMenu(repo, 'local task/usage-ring');
    expect(items.slice(0, 4)).toEqual([
      'Merge task/usage-ring into main',
      'Rebase main onto task/usage-ring',
      'Check out Enter',
      'New worktree from task/usage-ring',
    ]);
    const acts = items.indexOf('New branch here');
    expect(items.slice(acts, acts + 4)).toEqual([
      'New branch here',
      'Cherry-pick commit',
      'Reset main to this commit',
      'Revert commit',
    ]);
    expect(items.slice(-4)).toEqual(['Rename F2', 'Copy branch name', 'Copy commit hash', 'Delete Del']);
  });

  it('of a branch in another worktree is the worktree’s menu with the branch’s rows, nothing nested but Reset', async () => {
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
      'Copy branch name',
      'Copy path',
      'Remove…',
    ])
      expect(items).toContain(want);
    // Open stands for its Check out, Remove for its Delete; Solo and Hide once.
    expect(items).not.toContain('Check out');
    expect(items).not.toContain('Delete');
    expect(items.filter((i) => i === 'Solo')).toHaveLength(1);
    const subs = all('[role="menu"] [aria-haspopup="menu"]').map((s) => s.textContent?.trim());
    expect(subs).toEqual(['Reset main to this commit']);
  });
});

describe('a commit’s menu', () => {
  /** The rows of the graph are read, as where the menu opens. */
  async function withGraph(): Promise<RepoState> {
    const repo = await atlas();
    const head = repo.detail?.brief.head.oid ?? '';
    await vi.waitFor(() => expect(repo.graph.indexOf(head)).toBeGreaterThan(-1));
    return repo;
  }
  const idOf = (repo: RepoState, text: string) =>
    repo.graph.commits.find((c) => c.subject.startsWith(text))?.id ?? '';

  async function commitMenu(repo: RepoState, id: string): Promise<string[]> {
    show(CommitMenuBox, { projectId: ATLAS, repo, id });
    await settle();
    return menuOf($('#box'));
  }
  const row = (name: string) =>
    all('[role="menuitem"]').find((i) => i.textContent?.replace(/\s+/gu, ' ').trim() === name);

  it('groups going there, what it does for HEAD’s branch, copying it, and a tag; no filters', async () => {
    const repo = await withGraph();
    const id = idOf(repo, 'Add a resize test');
    const items = await commitMenu(repo, id);
    const rebase = `Rebase main onto ${id.slice(0, 7)}`;
    expect(items).toEqual([
      'Check out this commit',
      'New worktree from this commit',
      'New branch here',
      'Cherry-pick commit',
      rebase,
      'Reset main to this commit',
      'Revert commit',
      'Copy commit hash',
      'Copy message',
      'Copy link on GitHub',
      'Open on GitHub',
      'New tag here',
    ]);
    expect(all('[role="menu"] [role="separator"]')).toHaveLength(3);
    // A commit with no name at it: Rebase goes onto the commit itself, by its whole id.
    expect(row(rebase)?.getAttribute('aria-disabled')).not.toBe('true');
    const act = vi.spyOn(repo, 'act').mockResolvedValue(null);
    row(rebase)?.click();
    await settle();
    expect(act).toHaveBeenCalledWith({ op: 'rebase', onto: id });
  });

  it('keeps Revert of a commit HEAD lacks, off with its reason, once the commit is read too', async () => {
    const repo = await withGraph();
    const hunks = repo.refs?.locals.find((b) => b.name === 'task/git-hunks')?.oid ?? '';
    await commitMenu(repo, hunks);
    const why = 'main does not contain this commit: there is nothing to take back';
    expect(row('Revert commit')?.getAttribute('aria-disabled')).toBe('true');
    expect(row('Revert commit')?.getAttribute('aria-description')).toBe(why);
    // The read the menu asks for comes back: nothing changes under the pointer.
    await repo.needCommit(hunks);
    await settle();
    expect(row('Revert commit')?.getAttribute('aria-description')).toBe(why);
    // A branch is at it: Rebase goes onto the commit, named as any other.
    expect(row(`Rebase main onto ${hunks.slice(0, 7)}`)?.getAttribute('aria-disabled')).not.toBe('true');
  });

  it('cannot reset or rebase HEAD’s branch onto where it is', async () => {
    const repo = await withGraph();
    const head = repo.detail?.brief.head.oid ?? '';
    await commitMenu(repo, head);
    const why = 'main is at this commit already';
    expect(row('Reset main to this commit')?.getAttribute('aria-description')).toBe(why);
    expect(row(`Rebase main onto ${head.slice(0, 7)}`)?.getAttribute('aria-description')).toBe(why);
    expect(row('Revert commit')?.getAttribute('aria-disabled')).not.toBe('true');
  });
});
