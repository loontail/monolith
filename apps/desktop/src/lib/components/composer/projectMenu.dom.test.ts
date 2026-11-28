// New chat's plates of where it starts: the project's lists the projects, then where the
// picked one starts (New worktree last), then Add project under a line; a search that finds no
// project says so and offers nothing else to Enter; the branch's lists only where it starts. A
// worktree says where its folder is; New worktree is disabled with the reason where the folder has no
// repository; the worktrees' read shows its loading and its failure with Try again.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, press, settle, show } from '$lib/components/ui/dom';
import { i18n } from '$lib/i18n/index.svelte';
import type { Worktree } from '$lib/runtime/types';
import ProjectMenu from './ProjectMenu.svelte';

const t = i18n.t;
const NAMES = ['atlas', 'billing-api', 'cedar', 'docs', 'edge', 'forms', 'gateway', 'hub', 'web-admin'];
const projects = NAMES.map((name) => ({ id: name, name, path: `D:\\code\\${name}`, missing: false }));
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
    project: vi.fn(),
    worktree: vi.fn(),
    newWorktree: vi.fn(),
    retry: vi.fn(),
    add: vi.fn(),
    open: vi.fn(),
  };
  show(ProjectMenu, {
    part: 'project',
    projects,
    project: projects[0],
    worktrees: [] as Worktree[],
    worktree: null,
    head: 'main',
    onproject: calls.project,
    onworktree: calls.worktree,
    onnewworktree: calls.newWorktree,
    onretryworktrees: calls.retry,
    onadd: calls.add,
    onopen: calls.open,
    ...over,
  });
  return calls;
}

async function type(text: string): Promise<void> {
  const field = $('[data-overlay="popover"] [role="combobox"]') as HTMLInputElement;
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}

afterEach(cleanup);

describe("New chat's project plate", () => {
  it('lists the projects, where the picked one starts with New worktree last, then Add project under a line', async () => {
    const calls = mount({ worktrees: [TREE, INSIDE, DEEP] });
    await click('[data-chip="project"]');
    expect(calls.open).toHaveBeenCalledTimes(1);
    expect(words()).toEqual([
      ...NAMES,
      'main',
      'resize-clamp',
      'cedar-3f2',
      'aspen-41c',
      t('home.project.newWorktree'),
      t('home.project.add'),
    ]);
    expect(checked()).toEqual(['atlas', 'project.folder']);
    // New worktree is one of the places to start in; only Add project stands under the line.
    const start = $('[data-overlay="popover"] [data-value="project.newWorktree"]').closest('[role="group"]');
    expect(start?.contains($('[data-overlay="popover"] [data-value="wt1"]'))).toBe(true);
    const adds = all('[data-overlay="popover"] [data-pick-add]');
    expect(adds.map((a) => a.dataset.value)).toEqual(['ui.add']);
    // A worktree's folder: from the project's when inside it, else its path, a long one by its last
    // two folders with the whole path as the tooltip.
    expect(subs().slice(NAMES.length, NAMES.length + 4)).toEqual([
      t('home.start.folder'),
      t('home.start.worktree', { folder: 'C:\\trees\\resize-clamp' }),
      t('home.start.worktree', { folder: '.monolith\\worktrees\\cedar-3f2' }),
      t('home.start.worktree', { folder: '…\\atlas\\aspen-41c' }),
    ]);
    expect($('[data-overlay="popover"] [data-value="wt3"] [data-tip]').dataset.tip).toBe(DEEP.path);
    await click($('[data-overlay="popover"] [data-value="wt1"]'));
    expect(calls.worktree).toHaveBeenCalledWith('wt1');
  });

  it('a search that finds no project says so, and Enter picks nothing', async () => {
    const calls = mount();
    await click('[data-chip="project"]');
    await type('zzzq');
    expect(options()).toEqual([]);
    expect($('[data-overlay="popover"]').textContent).toContain(t('ui.nothingMatches'));
    expect($('[data-overlay="popover"]').textContent).not.toContain(t('home.project'));
    await press('Enter');
    expect(calls.newWorktree).not.toHaveBeenCalled();
    expect(calls.add).not.toHaveBeenCalled();
    // A match: only the projects, and Enter picks the first.
    await type('ed');
    expect(words()).toEqual(['cedar', 'edge']);
    await press('Enter');
    expect(calls.project).toHaveBeenCalledWith('cedar');
  });

  it('draws a project as its square, the plate, every row and its own folder', async () => {
    const look = (row: { name: string }) => ({
      glyph: row.name === 'atlas' ? ('map' as const) : ('initial' as const),
      letters: row.name.slice(0, 1).toUpperCase(),
      color: null,
    });
    mount({ head: null, look });
    const marks = (at: string) => all(`${at} [data-project-mark]`).map((m) => m.dataset.projectMark);
    expect(marks('[data-chip="project"]')).toEqual(['map']);
    await click('[data-chip="project"]');
    // Every project, then the project's own folder, where it has no branch to name.
    expect(marks('[data-overlay="popover"] [role="option"]')).toEqual([
      'map',
      ...NAMES.slice(1).map(() => 'initial'),
      'map',
    ]);
    expect(marks('[data-overlay="popover"] [data-value="project.folder"]')).toEqual(['map']);
  });

  it('New worktree is disabled with the reason where the folder has no repository', async () => {
    const calls = mount({ head: null, newWorktreeWhy: t('git.state.none') });
    await click('[data-chip="project"]');
    expect(words()).toContain(t('home.start.folder'));
    const row = $('[data-overlay="popover"] [data-value="project.newWorktree"]');
    expect(row.getAttribute('aria-disabled')).toBe('true');
    expect(row.textContent).toContain(t('git.state.none'));
    await click(row);
    expect(calls.newWorktree).not.toHaveBeenCalled();
  });
});

describe("New chat's branch plate", () => {
  it('says the branch it starts on and lists only where it starts', async () => {
    const calls = mount({ part: 'start', worktrees: [TREE], worktree: TREE });
    expect($('[data-chip="start"]').getAttribute('aria-label')).toBe(
      t('home.start.chip', { place: 'resize-clamp' }),
    );
    await click('[data-chip="start"]');
    expect(all('[data-overlay="popover"] [role="combobox"]')).toEqual([]);
    expect(words()).toEqual(['main', 'resize-clamp', t('home.project.newWorktree')]);
    expect(checked()).toEqual(['wt1']);
    await click($('[data-overlay="popover"] [data-value="project.folder"]'));
    expect(calls.worktree).toHaveBeenCalledWith(null);
    expect(calls.add).not.toHaveBeenCalled();
  });

  it("shows the worktrees' read: loading, then why it failed with Try again", async () => {
    const calls = mount({ part: 'start', worktreesState: 'loading' });
    await click('[data-chip="start"]');
    expect($('[data-overlay="popover"]').textContent).toContain(t('ui.loading'));
    await cleanup();
    const failed = mount({ part: 'start', worktreesState: { message: 'the registry could not be read' } });
    await click('[data-chip="start"]');
    expect($('[data-overlay="popover"] [data-pick-failed]').textContent).toContain(
      'the registry could not be read',
    );
    await click($('[data-overlay="popover"] [data-value="project.worktrees.retry"]'));
    expect(failed.retry).toHaveBeenCalledTimes(1);
    expect(calls.retry).not.toHaveBeenCalled();
  });
});
