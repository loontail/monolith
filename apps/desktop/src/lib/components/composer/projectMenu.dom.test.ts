// New chat's plates of where it starts: the project's lists the projects, then where the
// picked one starts, then New worktree and Add project under one line; a search that finds no
// project says so and offers nothing else to Enter; the branch's lists only where it starts. New
// worktree is disabled with the reason where the folder has no repository; the worktrees' read shows
// its loading and its failure with Try again.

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
  it('lists the projects, where the picked one starts, then New worktree and Add project under one line', async () => {
    const calls = mount({ worktrees: [TREE] });
    await click('[data-chip="project"]');
    expect(calls.open).toHaveBeenCalledTimes(1);
    expect(words()).toEqual([
      ...NAMES,
      'main',
      'resize-clamp',
      t('home.project.newWorktree'),
      t('home.project.add'),
    ]);
    expect(checked()).toEqual(['atlas', 'project.folder']);
    const adds = all('[data-overlay="popover"] [data-pick-add]');
    expect(adds.map((a) => a.dataset.value)).toEqual(['project.newWorktree', 'ui.add']);
    // One block, in view while the projects scroll.
    expect(adds[0]?.parentElement).toBe(adds[1]?.parentElement);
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

  it('New worktree is disabled with the reason where the folder has no repository', async () => {
    const calls = mount({ head: null, newWorktreeWhy: t('git.state.none') });
    await click('[data-chip="project"]');
    expect(words()).toContain(t('home.start.folder'));
    const row = $('[data-overlay="popover"] [data-value="project.newWorktree"]');
    expect(row.getAttribute('aria-disabled')).toBe('true');
    expect(row.dataset.tip).toBe(t('git.state.none'));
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
