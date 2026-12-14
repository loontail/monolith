// The right column beside the Git tab: what a click and the keys on the graph and the refs lay over
// it, what its buttons do with what the graph selects, and where Esc, F6 and Enter take the focus.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { afterPaint } from '$lib/afterPaint';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import { openCommit } from '$lib/git/open';
import type { RepoState } from '$lib/git/repo.svelte';
import { gitUi } from '$lib/git/ui.svelte';
import { islands } from '@monolith/design-system/islands';
import { gitId } from '$lib/layout/strip';
import { layout } from '$lib/stores';
import { DEFAULT_COLUMN } from '$lib/stores/layout.svelte';
import { runAction } from '../shell/actions';
import { $, all, cleanup, click, press, settle, show } from '@monolith/design-system/dom';
import Harness from './fixtures/GitColumn.svelte';

// Where it stands and what it does, not how it moves: what moves ends at once (lib/motion).
vi.mock('svelte/motion', async (original) => ({
  ...(await original<typeof import('svelte/motion')>()),
  prefersReducedMotion: { current: true },
}));

const GitColumn = Harness as unknown as Component<Record<string, never>>;

let repo: RepoState;

/** What the column shows: closed, or its pane. */
const pane = () => document.querySelector<HTMLElement>('aside[data-panel]')?.dataset.panel ?? null;
const lit = () => all('[data-panel-button][aria-pressed="true"]').map((b) => b.dataset.panelButton);
const button = (id: string) => $(`[data-panel-button="${id}"]`);
const row = (id: string) => $(`[data-git-rows] [data-git-row="${id}"]`);
const rows = () => $('[data-git-rows]');
/** Commits of the graph, the newest first, without stashes. */
const commits = () => repo.graph.commits.filter((c) => !c.stash).map((c) => c.id);

beforeEach(async () => {
  await installDevMocks('ref');
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const found = view ? git.repo(view.id) : undefined;
  if (!found) throw new Error('no atlas');
  repo = found;
  await repo.refresh();
  await repo.needRefs();
  layout.contentWidth = 1184;
  layout.openGit(ATLAS);
});
afterEach(async () => {
  await cleanup();
  layout.forceClose([gitId(ATLAS)]);
  layout.column = DEFAULT_COLUMN;
  layout.panelWidth = null;
  layout.contentWidth = 0;
});

/** Two commits one right under the other in the graph, no stash between them. */
function adjacent(): [string, string] {
  const all = repo.graph.commits;
  const at = all.findIndex((c, i) => !c.stash && all[i + 1] && !all[i + 1]?.stash);
  return [all[at]?.id ?? '', all[at + 1]?.id ?? ''];
}

/**
 * The Git tab on screen with the column as `start` leaves it: the user's panel, Commit details laid
 * over it, or closed (null); 'as left': untouched.
 */
async function opened(start: 'changes' | 'commit' | 'files' | null | 'as left' = 'changes'): Promise<void> {
  show(GitColumn, {});
  await vi.waitFor(() => expect(document.querySelector('[data-git-rows] [data-git-row]')).not.toBeNull());
  await settle();
  if (start === null) layout.closePanel();
  else if (start === 'commit') layout.showColumn(start);
  else if (start !== 'as left') layout.openPanel(start);
  await settle();
}

/** The keys' cursor down the graph to a commit, as the arrows leave it. */
async function keysTo(id: string): Promise<void> {
  rows().focus();
  for (let step = 0; step < 20; step++) {
    if (repo.selection.kind === 'commit' && repo.selection.id === id) return;
    await press('ArrowDown');
  }
  expect(repo.selection).toEqual({ kind: 'commit', id });
}

describe('a click on the graph', () => {
  it('on a commit shows Commit details, whatever the column showed, and opens a closed one', async () => {
    for (const start of [null, 'commit', 'changes', 'files'] as const) {
      await opened(start);
      const [first, second] = commits();
      await click(row(first ?? ''));
      // A pane of the tab's own: no button in the frame row, none lit.
      expect([pane(), lit()], String(start)).toEqual(['commit', []]);
      await click(row(second ?? ''));
      expect([pane(), repo.selection]).toEqual(['commit', { kind: 'commit', id: second }]);
      await cleanup();
      repo.select({ kind: 'work' });
    }
  });

  it('selects a commit as the mouse’s button goes down; the click of that press selects nothing more', async () => {
    await opened(null);
    const [first, second] = commits();
    const picked = vi.spyOn(repo, 'select');
    const down = new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerType: 'mouse',
    });
    row(first ?? '').dispatchEvent(down);
    await settle();
    expect([repo.selection, pane(), down.defaultPrevented]).toEqual([
      { kind: 'commit', id: first },
      'commit',
      true,
    ]);
    // The list's row takes the focus, as the press would have given it.
    expect(document.activeElement).toBe(row(first ?? ''));
    row(first ?? '').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    await settle();
    expect(picked).toHaveBeenCalledTimes(1);
    // With Ctrl, on the click: several.
    await click(row(second ?? ''), { ctrlKey: true });
    expect(repo.selection.kind).toBe('commits');
    picked.mockRestore();
  });

  it('on several commits or a stash shows Commit details too', async () => {
    await opened(null);
    const [first, second] = commits();
    await click(row(first ?? ''));
    layout.closePanel();
    await settle();
    await click(row(second ?? ''), { ctrlKey: true });
    expect([repo.selection.kind, pane()]).toEqual(['commits', 'commit']);
    layout.closePanel();
    const stash = repo.graph.commits.find((c) => c.stash);
    await settle();
    await click(row(stash?.id ?? ''));
    expect([repo.selection.kind, pane()]).toEqual(['stash', 'commit']);
  });

  it('on the uncommitted changes shows Changes, and opens a closed column', async () => {
    for (const start of [null, 'commit', 'changes', 'files'] as const) {
      await opened(start);
      if (start === 'commit') await click(row(commits()[0] ?? ''));
      await click(row('work'));
      expect([pane(), repo.selection], String(start)).toEqual(['changes', { kind: 'work' }]);
      await cleanup();
    }
  });

  it('on the uncommitted changes lights no button: the lit one is the user’s, beside every tab', async () => {
    const readme = {
      id: 'file:atlas|readme.md',
      kind: 'file',
      title: 'README.md',
      projectId: ATLAS,
    } as const;
    await opened('files');
    await click(row('work'));
    expect([pane(), lit()]).toEqual(['changes', []]);
    layout.open(readme);
    await settle();
    expect([pane(), lit()]).toEqual(['files', ['files']]);
    layout.openGit(ATLAS);
    await settle();
    expect([pane(), lit()]).toEqual(['files', ['files']]);
    // Changes' button there makes it the user's panel, lit; pressed again, the column closes.
    await click(row('work'));
    await click(button('changes'));
    expect([pane(), lit(), layout.column]).toEqual(['changes', ['changes'], { id: 'changes', open: true }]);
    await click(button('changes'));
    expect([pane(), lit()]).toEqual([null, []]);
    layout.forceClose([readme.id]);
  });

  it('leaves the focus in the graph; Enter takes it to the column’s first control', async () => {
    await opened(null);
    await click(row(commits()[0] ?? ''));
    expect(document.activeElement?.closest('aside')).toBeNull();
    rows().focus();
    await press('ArrowDown');
    layout.closePanel();
    await settle();
    await press('Enter');
    await vi.waitFor(() =>
      expect(document.activeElement?.closest('aside[data-panel="commit"]')).not.toBeNull(),
    );
  });

  it('Enter right after the arrows waits for the commit they selected: the focus is not lost with the one before', async () => {
    await opened(null);
    const [first, second] = adjacent();
    await click(row(first));
    await vi.waitFor(() => expect($('aside[data-panel="commit"] [data-git-details]')).not.toBeNull());
    // The next commit takes a while to read: the one before shows meanwhile.
    const read = repo.readCommit.bind(repo);
    const slow = vi.spyOn(repo, 'readCommit').mockImplementation((id) => {
      if (id === second) setTimeout(() => read(id), 150);
      else read(id);
    });
    try {
      rows().focus();
      await press('ArrowDown');
      await press('Enter');
      await vi.waitFor(() => {
        const details = document.activeElement?.closest<HTMLElement>(
          'aside[data-panel="commit"] [data-git-shows]',
        );
        expect(details?.dataset.gitShows).toBe(`commit:${second}`);
      });
      // It stays there once the commit's details are all in.
      await new Promise((done) => setTimeout(done, 200));
      await settle();
      expect(document.activeElement?.closest('aside[data-panel="commit"]')).not.toBeNull();
    } finally {
      slow.mockRestore();
    }
  });
});

describe('the keys on the graph', () => {
  it('from the uncommitted changes onto a commit: Changes follows, a closed column or another pane stays', async () => {
    const [first] = commits();
    await opened('changes');
    await keysTo(first ?? '');
    expect(pane()).toBe('commit');
    await cleanup();
    repo.select({ kind: 'work' });
    for (const start of [null, 'files'] as const) {
      await opened(start);
      await keysTo(first ?? '');
      expect(pane(), String(start)).toBe(start);
      await cleanup();
      repo.select({ kind: 'work' });
    }
  });

  it('between commits keep Commit details on the one selected, and leave Changes as it is', async () => {
    const [first, second] = adjacent();
    await opened('changes');
    await click(row(first));
    await press('ArrowDown');
    expect([pane(), repo.selection]).toEqual(['commit', { kind: 'commit', id: second }]);
    layout.togglePanel('changes');
    await settle();
    await press('ArrowUp');
    expect([pane(), repo.selection]).toEqual(['changes', { kind: 'commit', id: first }]);
  });

  it('back on the uncommitted changes, or Esc there: Commit details is Changes again, the rest stays', async () => {
    const [first] = commits();
    await opened('changes');
    await click(row(first ?? ''));
    await press('ArrowUp');
    expect([repo.selection, pane()]).toEqual([{ kind: 'work' }, 'changes']);
    await click(row(first ?? ''));
    await press('Escape');
    expect([repo.selection, pane()]).toEqual([{ kind: 'work' }, 'changes']);
    for (const start of [null, 'files'] as const) {
      await click(row(first ?? ''));
      if (start === null) layout.closePanel();
      else layout.togglePanel(start);
      await settle();
      rows().focus();
      await press('ArrowUp');
      expect([repo.selection, pane()], String(start)).toEqual([{ kind: 'work' }, start]);
    }
  });
});

describe('the column’s buttons', () => {
  it('Changes with a commit selected: the band stays on it; pressed again it closes', async () => {
    const [first] = commits();
    await opened('changes');
    await click(row(first ?? ''));
    await click(button('changes'));
    expect([pane(), repo.selection]).toEqual(['changes', { kind: 'commit', id: first }]);
    expect(row(first ?? '').getAttribute('aria-selected')).toBe('true');
    await click(button('changes'));
    expect(pane()).toBeNull();
    await click(button('changes'));
    expect([pane(), repo.selection]).toEqual(['changes', { kind: 'commit', id: first }]);
    await click(button('files'));
    await click(button('changes'));
    expect(pane()).toBe('changes');
  });

  it('Commit details asked for with the uncommitted changes selected selects HEAD’s commit, closed or not', async () => {
    const head = repo.head?.oid;
    for (const start of [null, 'changes', 'files'] as const) {
      await opened(start);
      expect(repo.selection).toEqual({ kind: 'work' });
      // Its command.
      layout.openPanel('commit');
      await settle();
      expect([pane(), repo.selection], String(start)).toEqual(['commit', { kind: 'commit', id: head }]);
      // Closed, the column is as it was before it: closed.
      layout.closePanel();
      await settle();
      expect(pane()).toBeNull();
      await cleanup();
      repo.select({ kind: 'work' });
    }
  });

  it('Ctrl+Alt+B closes Commit details with the column, and opens the user’s own panel', async () => {
    const [first] = commits();
    await opened('files');
    await click(row(first ?? ''));
    runAction('rightSide');
    await settle();
    expect([pane(), layout.column]).toEqual([null, { id: 'files', open: false }]);
    runAction('rightSide');
    await settle();
    expect([pane(), repo.selection]).toEqual(['files', { kind: 'commit', id: first }]);
  });

  it('has no Commit details before the first commit, nor where the tab cannot read its checkout', async () => {
    await opened('changes');
    expect(layout.fits('commit')).toBe(true);
    // Nothing of the tab's own stands in the frame row.
    expect(document.querySelector('[data-panel-button="commit"]')).toBeNull();
    const detail = repo.detail;
    if (!detail) throw new Error('no state');
    repo.detail = {
      ...detail,
      brief: { ...detail.brief, head: { kind: 'unborn', branch: 'main', oid: null, label: 'main' } },
    };
    await settle();
    expect(layout.fits('commit')).toBe(false);
    repo.detail = detail;
    await settle();
    expect(layout.fits('commit')).toBe(true);
  });
});

describe('the refs', () => {
  it('a click on a branch shows its commit in Commit details; the arrows only select', async () => {
    await opened(null);
    // In the head's Filters, a group's list beside its row, which stays open as its rows are chosen.
    await click('[data-git-tool="filters"]');
    await click('[data-git-refs-group="local"]');
    const list = $('[data-git-refs-side="local"] [role="listbox"]');
    const main = $('[data-git-refs-side="local"] [data-ref-row="local main"]');
    await click(main);
    expect([repo.selection.kind, pane()]).toEqual(['commit', 'commit']);
    layout.closePanel();
    await settle();
    list.focus();
    await press('ArrowDown');
    expect(pane()).toBeNull();
    // A stash's row too, by Enter.
    await click('[data-git-refs-group="stashes"]');
    const stashes = $('[data-git-refs-side="stashes"] [role="listbox"]');
    const stash = all('[data-git-refs-side="stashes"] [data-ref-row]').find((el) =>
      el.dataset.refRow?.startsWith('stash '),
    );
    if (!stash) throw new Error('no stash row');
    await click(stash);
    layout.closePanel();
    await settle();
    stashes.focus();
    await press('Enter');
    expect([repo.selection.kind, pane()]).toEqual(['stash', 'commit']);
  });
});

describe('where the column comes from', () => {
  it('a commit opened from elsewhere shows in Commit details, also from a tab that was not open', async () => {
    await opened(null);
    const id = commits()[2] ?? '';
    openCommit(ATLAS, repo.id, id);
    await settle();
    expect([repo.selection, pane()]).toEqual([{ kind: 'commit', id }, 'commit']);
    await cleanup();
    // A tab that mounts aimed at it shows it; one that mounts on its own shows the user's column.
    layout.column = { id: 'changes', open: false };
    layout.forceClose([gitId(ATLAS)]);
    layout.openGit(ATLAS);
    repo.show(id);
    gitUi.aimed = repo.id;
    await opened('as left');
    expect(pane()).toBe('commit');
    await cleanup();
    layout.forceClose([gitId(ATLAS)]);
    layout.openGit(ATLAS);
    await opened('as left');
    expect([repo.selection, pane()]).toEqual([{ kind: 'work' }, null]);
  });

  it('a commit opened from another tab shows when the Git tab’s view comes a frame after the press', async () => {
    await opened(null);
    const id = commits()[2] ?? '';
    await cleanup();
    layout.forceClose([gitId(ATLAS)]);
    openCommit(ATLAS, repo.id, id);
    // The centre makes the view of a tab a press chose once the frame of that press is on screen
    // (CenterArea): the tab mounts then, and takes what it was opened at.
    await new Promise<void>((done) => afterPaint(done));
    await opened('as left');
    expect([repo.selection, pane()]).toEqual([{ kind: 'commit', id }, 'commit']);
  });

  it('a file clicked in Files beside Git comes on screen with Files beside it, and stays', async () => {
    // Changes picked beside a file before: the column is one, Files picked in Git is what stays.
    const readme = {
      id: 'file:atlas|readme.md',
      kind: 'file',
      title: 'README.md',
      projectId: ATLAS,
    } as const;
    layout.open(readme);
    layout.openPanel('changes');
    layout.openGit(ATLAS);
    await opened('files');
    const file = await vi.waitFor(() => $('aside[data-panel="files"] [data-file-row="Cargo.toml"]'));
    await click(file);
    await settle();
    const opened_ = layout.active;
    expect([opened_.kind, opened_.title, pane(), lit()]).toEqual(['file', 'Cargo.toml', 'files', ['files']]);
    await settle();
    expect(layout.active.id).toBe(opened_.id);
    layout.forceClose([opened_.id, readme.id]);
  });

  it('leaving Git takes away what the graph laid over the column: back there the user’s shows', async () => {
    await opened('files');
    await click(row(commits()[0] ?? ''));
    expect([pane(), lit()]).toEqual(['commit', []]);
    // A file of the project, beside which the Git tab's GitTab of the harness stays out of sight.
    layout.open({ id: 'file:atlas|readme.md', kind: 'file', title: 'README.md', projectId: ATLAS });
    await settle();
    expect(pane()).toBe('files');
    layout.openGit(ATLAS);
    await settle();
    expect([pane(), lit(), repo.selection.kind]).toEqual(['files', ['files'], 'commit']);
    layout.forceClose(['file:atlas|readme.md']);
  });
});

describe('the keys', () => {
  it('Esc in the graph closes a floating column first, then goes back', async () => {
    layout.contentWidth = 600;
    await opened(null);
    await click(row(commits()[0] ?? ''));
    expect([layout.floats, pane()]).toEqual([true, 'commit']);
    rows().focus();
    const root = document.documentElement;
    root.removeAttribute('data-keys');
    await press('Escape');
    expect([pane(), repo.selection.kind]).toEqual([null, 'commit']);
    // The key moved the focus to the rows: their ring shows, after the click too.
    expect([document.activeElement, root.hasAttribute('data-keys')]).toEqual([rows(), true]);
    root.removeAttribute('data-keys');
    await press('Escape');
    expect(repo.selection).toEqual({ kind: 'work' });
    expect(root.hasAttribute('data-keys')).toBe(true);
    root.removeAttribute('data-keys');
    // A click on the rows keeps it open; anywhere else closes it.
    await click(row(commits()[1] ?? ''));
    await click(row(commits()[2] ?? ''));
    expect(pane()).toBe('commit');
    await click('#outside');
    expect(pane()).toBeNull();
  });

  it('a floating column open over the tab has its place beside the graph', async () => {
    // 900 x 560 with the side bar: the graph alone while the column is closed.
    layout.contentWidth = 644;
    await opened(null);
    const tab = $('[data-git-tab]');
    expect([layout.floats, tab.style.paddingRight, islands.main]).toEqual([true, '', { left: 0, right: 0 }]);
    await click(row(commits()[0] ?? ''));
    // The column leaves the graph its 272 and the frame's 8: 364 wide, the tab 372 short of its right.
    expect([pane(), tab.style.paddingRight, islands.main]).toEqual([
      'commit',
      '372px',
      { left: 0, right: 372 },
    ]);
    // Nothing of the tab is under it: a click on the graph's head keeps it.
    await click('[data-git-toolbar]');
    expect(pane()).toBe('commit');
    // Dragged wider, it stays so.
    layout.setPanelWidth(640);
    await settle();
    expect(tab.style.paddingRight).toBe('372px');
    await click('#outside');
    expect([pane(), tab.style.paddingRight, islands.main]).toEqual([null, '', { left: 0, right: 0 }]);
  });

  it('Esc in the column goes to a file standing in the graph’s place, and there back to the graph', async () => {
    await opened('changes');
    repo.open({ kind: 'unstaged', path: 'crates/runtime/src/session.rs', from: null });
    await vi.waitFor(() =>
      expect(document.querySelector('[data-column-return]:not([data-git-rows])')).not.toBeNull(),
    );
    $('aside[data-panel="changes"] [data-git-panel-more]').focus();
    await press('Escape');
    expect(document.activeElement?.closest('[data-git-file]')).not.toBeNull();
    await press('Escape');
    expect([repo.centre, document.activeElement]).toEqual([null, rows()]);
  });

  it('F6 goes round the graph and the column, from the column too; Esc there to the graph', async () => {
    await opened('changes');
    await click(row(commits()[0] ?? ''));
    const inColumn = () => document.activeElement?.closest('aside[data-panel="commit"]') != null;
    rows().focus();
    await press('F6');
    expect(inColumn()).toBe(true);
    await press('F6');
    expect(document.activeElement).toBe(rows());
    await press('F6', { shiftKey: true });
    expect(inColumn()).toBe(true);
    await press('F6', { shiftKey: true });
    expect(document.activeElement).toBe(rows());
    await press('F6');
    await press('Escape');
    expect([document.activeElement, pane()]).toEqual([rows(), 'commit']);
  });
});
