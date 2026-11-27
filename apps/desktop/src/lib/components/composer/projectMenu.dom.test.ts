// New chat's project menu (docs/design/redesign/chat.md 2.10): a search that finds no project says so
// and offers nothing else to Enter; New worktree and Add project stand under one line, New worktree
// disabled with the reason where the folder has no repository; the worktrees' read shows its loading
// and its failure with Try again.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, press, settle, show } from '$lib/components/ui/dom';
import { i18n } from '$lib/i18n/index.svelte';
import type { Worktree } from '$lib/runtime/types';
import ProjectMenu from './ProjectMenu.svelte';

const t = i18n.t;
const NAMES = ['atlas', 'billing-api', 'cedar', 'docs', 'edge', 'forms', 'gateway', 'hub', 'web-admin'];
const projects = NAMES.map((name) => ({ id: name, name, missing: false }));
const options = () => all('[data-overlay="popover"] [role="option"]');
const words = () => options().map((o) => o.textContent?.replace(/\s+/gu, ' ').trim());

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
    projects,
    project: projects[0],
    worktrees: [] as Worktree[],
    worktree: null,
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

describe("New chat's project menu", () => {
  it('lists the projects, then New worktree and Add project under one line', async () => {
    const calls = mount();
    await click('[data-chip="project"]');
    expect(calls.open).toHaveBeenCalledTimes(1);
    expect(words()).toEqual([...NAMES, t('home.project.newWorktree'), t('home.project.add')]);
    const adds = all('[data-overlay="popover"] [data-pick-add]');
    expect(adds.map((a) => a.dataset.value)).toEqual(['project.newWorktree', 'ui.add']);
    // One block, in view while the projects scroll.
    expect(adds[0]?.parentElement).toBe(adds[1]?.parentElement);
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
    const calls = mount({ newWorktreeWhy: t('git.state.none') });
    await click('[data-chip="project"]');
    const row = $('[data-overlay="popover"] [data-value="project.newWorktree"]');
    expect(row.getAttribute('aria-disabled')).toBe('true');
    expect(row.dataset.tip).toBe(t('git.state.none'));
    await click(row);
    expect(calls.newWorktree).not.toHaveBeenCalled();
  });

  it("shows the worktrees' read under the project: loading, then why it failed with Try again", async () => {
    const calls = mount({ worktreesState: 'loading' });
    await click('[data-chip="project"]');
    expect($('[data-overlay="popover"]').textContent).toContain(t('ui.loading'));
    await cleanup();
    const failed = mount({ worktreesState: { message: 'the registry could not be read' } });
    await click('[data-chip="project"]');
    expect($('[data-overlay="popover"] [data-pick-failed]').textContent).toContain(
      'the registry could not be read',
    );
    await click($('[data-overlay="popover"] [data-value="project.worktrees.retry"]'));
    expect(failed.retry).toHaveBeenCalledTimes(1);
    expect(calls.retry).not.toHaveBeenCalled();
  });
});
