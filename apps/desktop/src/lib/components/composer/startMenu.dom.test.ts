// New chat's plate of where in its project the chat starts ("Starts in: main", words only, as the
// card's other plates): the project's folder on its branch, its worktrees, New worktree last; no
// projects and no field to find one (the side bar's switcher switches them). A
// worktree says where its folder is; New worktree is disabled with the reason where the folder has no
// repository; the worktrees' read shows its loading and its failure with Try again.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, show } from '@monolith/design-system/dom';
import { i18n } from '$lib/i18n/index.svelte';
import type { Worktree } from '$lib/runtime/types';
import StartMenu from './StartMenu.svelte';

const t = i18n.t;
const PROJECT = { name: 'atlas', path: 'D:\\code\\atlas' };
const options = () => all('[data-overlay="popover"] [role="option"]');
/** Each row's first line. */
const words = () =>
  options().map((o) => (o.querySelector('.truncate') ?? o).textContent?.replace(/\s+/gu, ' ').trim());
const checked = () =>
  options()
    .filter((o) => o.querySelector('svg.text-fg') !== null)
    .map((o) => o.dataset.value);

const TREE: Worktree = {
  id: 'wt1',
  projectId: 'atlas',
  path: 'C:\\trees\\resize-clamp',
  branch: 'monolith/resize-clamp',
  base: 'main',
  baseCommit: null,
  mainCheckout: 'D:\\code\\atlas',
  subdir: '',
  ports: null,
  createdAt: 0,
  removedAt: null,
};
/** One in the project's own folder. */
const INSIDE: Worktree = {
  ...TREE,
  id: 'wt2',
  path: 'D:\\code\\atlas\\.monolith\\worktrees\\cedar-3f2',
  branch: 'monolith/cedar-3f2',
};
/** One deep in another folder. */
const DEEP: Worktree = {
  ...TREE,
  id: 'wt3',
  path: 'E:\\trees\\5d1c0e9a2b7f\\atlas\\aspen-41c',
  branch: 'monolith/aspen-41c',
};
/** Each row's second line. */
const subs = () =>
  options().map((o) => o.querySelector('.text-label.text-muted')?.textContent?.trim() ?? null);

function mount(over: Record<string, unknown> = {}) {
  const calls = {
    worktree: vi.fn(),
    newWorktree: vi.fn(),
    retry: vi.fn(),
    open: vi.fn(),
  };
  show(StartMenu, {
    project: PROJECT,
    worktrees: [] as Worktree[],
    worktree: null,
    head: 'main',
    onworktree: calls.worktree,
    onnewworktree: calls.newWorktree,
    onretryworktrees: calls.retry,
    onopen: calls.open,
    ...over,
  });
  return calls;
}

afterEach(cleanup);

describe("New chat's branch plate", () => {
  it('lists where the project starts: its folder on its branch, its worktrees, New worktree last', async () => {
    const calls = mount({ worktrees: [TREE, INSIDE, DEEP] });
    expect($('[data-chip="start"]').getAttribute('aria-label')).toBe(t('home.start.chip', { place: 'main' }));
    await click('[data-chip="start"]');
    expect(calls.open).toHaveBeenCalledTimes(1);
    // No projects, no field to find one, nothing that adds one.
    expect(all('[data-overlay="popover"] [role="combobox"]')).toEqual([]);
    expect(all('[data-overlay="popover"] [data-pick-add]')).toEqual([]);
    expect(words()).toEqual([
      'main',
      'resize-clamp',
      'cedar-3f2',
      'aspen-41c',
      t('home.project.newWorktree'),
    ]);
    expect(checked()).toEqual(['project.folder']);
    // A worktree's folder: from the project's when inside it, else its path, a long one by its last
    // two folders with the whole path as the tooltip.
    expect(subs().slice(0, 4)).toEqual([
      t('home.start.folder'),
      t('home.start.worktree', { folder: 'C:\\trees\\resize-clamp' }),
      t('home.start.worktree', { folder: '.monolith\\worktrees\\cedar-3f2' }),
      t('home.start.worktree', { folder: '…\\atlas\\aspen-41c' }),
    ]);
    expect($('[data-overlay="popover"] [data-value="wt3"] [data-tip]').dataset.tip).toBe(DEEP.path);
    await click($('[data-overlay="popover"] [data-value="wt1"]'));
    expect(calls.worktree).toHaveBeenCalledWith('wt1');
  });

  it('says the worktree it starts in, and its folder is a pick back', async () => {
    const calls = mount({ worktrees: [TREE], worktree: TREE });
    expect($('[data-chip="start"]').getAttribute('aria-label')).toBe(
      t('home.start.chip', { place: 'resize-clamp' }),
    );
    await click('[data-chip="start"]');
    expect(words()).toEqual(['main', 'resize-clamp', t('home.project.newWorktree')]);
    expect(checked()).toEqual(['wt1']);
    await click($('[data-overlay="popover"] [data-value="project.folder"]'));
    expect(calls.worktree).toHaveBeenCalledWith(null);
  });

  it('says "Starts in: The project folder" in words where it has no branch, its list the square', async () => {
    const look = { glyph: 'map' as const, letters: 'A', color: null, emoji: null };
    mount({ head: null, worktrees: [TREE], look });
    const marks = (at: string) => all(`${at} [data-project-mark]`).map((m) => m.dataset.projectMark);
    // A plate as the model's is: words only.
    expect(marks('[data-chip="start"]')).toEqual([]);
    expect($('[data-chip="start"]').querySelector('svg:not(.lucide-chevron-down)')).toBeNull();
    expect($('[data-chip="start"]').textContent?.replace(/\s+/gu, ' ').trim()).toBe(
      t('home.start.chip', { place: t('home.start.folder') }),
    );
    await click('[data-chip="start"]');
    expect(marks('[data-overlay="popover"] [role="option"]')).toEqual(['map']);
    expect(marks('[data-overlay="popover"] [data-value="project.folder"]')).toEqual(['map']);
  });

  it('New worktree is disabled with the reason where the folder has no repository', async () => {
    const calls = mount({ head: null, worktrees: [TREE], newWorktreeWhy: t('git.state.none') });
    await click('[data-chip="start"]');
    expect(words()).toContain(t('home.start.folder'));
    const row = $('[data-overlay="popover"] [data-value="project.newWorktree"]');
    expect(row.getAttribute('aria-disabled')).toBe('true');
    expect(row.textContent).toContain(t('git.state.none'));
    await click(row);
    expect(calls.newWorktree).not.toHaveBeenCalled();
  });

  it("shows the worktrees' read: loading, then why it failed with Try again", async () => {
    const calls = mount({ worktreesState: 'loading' });
    await click('[data-chip="start"]');
    expect($('[data-overlay="popover"]').textContent).toContain(t('ui.loading'));
    await cleanup();
    const failed = mount({ worktreesState: { message: 'the registry could not be read' } });
    await click('[data-chip="start"]');
    expect($('[data-overlay="popover"] [data-pick-failed]').textContent).toContain(
      'the registry could not be read',
    );
    await click($('[data-overlay="popover"] [data-value="project.worktrees.retry"]'));
    expect(failed.retry).toHaveBeenCalledTimes(1);
    expect(calls.retry).not.toHaveBeenCalled();
  });
});
