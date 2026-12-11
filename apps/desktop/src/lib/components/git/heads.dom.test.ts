// The Git tab's pane heads in a DOM: the commit pane says what it shows and ends in what can be
// done with it (a commit's hash to copy, a stash's Apply and Pop, the menu its row has); the graph
// pane's head starts with the repository where there are several (its one control with a word, its
// pick another repository's tab; the branch is the right column's head's), and has
// every tool an icon, its name, what it does and its keys its tooltip, in groups parted by hairlines,
// the sync ones first, the count of the one that is due in ink, no button filled (the commit pane has
// the main one), and Filters (the refs, in popovers of their groups) and Find at its end, one Tab
// stop with the arrows along them, what makes and the history in a menu where it has no room;
// the graph and the commit pane are panes whose heads close what scrolls under them, the graph's
// under its ruled table head, whose edges are the keys' and those over its rows the pointer's; the
// refs' find line and + stand over what scrolls in their popover.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git, gitOps } from '$lib/git';
import { RunningOp } from '$lib/git/ops.svelte';
import type { RepoState } from '$lib/git/repo.svelte';
import { gitUi } from '$lib/git/ui.svelte';
import {
  $,
  all,
  cleanup,
  click,
  measureCuts,
  press,
  resizeCuts,
  settle,
  show,
} from '@monolith/design-system/dom';
import ColumnOf from './CommitColumn.svelte';
import GraphOf from './GraphView.svelte';
import RefsOf from './RefsList.svelte';
import PanelOf from './RefsPanel.svelte';
import ToolbarOf from './GitToolbar.svelte';
import TabOf from './GitTab.svelte';
import { islands } from '@monolith/design-system/islands';
import { layout } from '$lib/stores';
import { DEFAULT_COLUMN } from '$lib/stores/layout.svelte';

type View = Component<Record<string, unknown>>;
const CommitColumn = ColumnOf as unknown as View;
const GraphView = GraphOf as unknown as View;
const RefsList = RefsOf as unknown as View;
const RefsPanel = PanelOf as unknown as View;
const GitToolbar = ToolbarOf as unknown as View;
const GitTab = TabOf as unknown as View;

let repo: RepoState;
let stop: () => void = () => {};
const words = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/gu, ' ').trim() ?? '';

beforeEach(async () => {
  await installDevMocks('ref');
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const found = view ? git.repo(view.id) : undefined;
  if (!found) throw new Error('no atlas');
  repo = found;
  stop = repo.look('tab');
  await repo.refresh();
  await repo.needRefs();
});
afterEach(async () => {
  stop();
  repo.draft = '';
  await cleanup();
});

async function scroll(el: HTMLElement, top: number): Promise<void> {
  el.scrollTop = top;
  el.dispatchEvent(new Event('scroll'));
  await settle();
}

describe('the commit pane’s head', () => {
  /** The names of the open menu's rows. */
  const items = () => all('[data-overlay="menu"] [role^="menuitem"]').map((i) => words(i));

  it('says Commit while a commit shows and ends in its menu, that of its row; its hash is its facts’', async () => {
    const commit = repo.graph.commits.find((c) => !c.stash && c.parents.length === 1);
    if (!commit) throw new Error('no commit');
    show(CommitColumn, { projectId: ATLAS, repo });
    repo.show(commit.id);
    await repo.needCommit(commit.id);
    await settle();
    const head = $('[data-git-column-head]');
    // The right panel's head, the pane's own: 44 high as every panel's.
    expect(head.hasAttribute('data-pane-head')).toBe(true);
    expect(head.dataset.measure).toBe('panel-header');
    expect(words(head.querySelector('[data-cut-text]'))).toBe('Commit');
    // Its title alone: the hash to copy stands in the commit's facts, whole.
    expect(head.querySelector('[data-git-hash], [data-git-copy-hash]')).toBeNull();
    expect(head.textContent).not.toContain(commit.id.slice(0, 7));
    expect($('[data-git-details] [data-git-copy-hash]').getAttribute('aria-label')).toBe('Copy the hash');
    // The sync tools are the graph's.
    expect(head.querySelector('[data-git-sync], [data-git-tool]')).toBeNull();
    // More actions, an icon at its end, 8 px in.
    const more = $('[data-git-column-head] [data-git-column-more]');
    expect(more.getAttribute('aria-label')).toBe('More actions');
    expect(head.lastElementChild).toBe(more);
    expect(more.dataset.iconButton).toBe('ghost');
    await click(more);
    expect(items()).toEqual(
      expect.arrayContaining(['Check out this commit', 'New branch here', 'Copy commit hash']),
    );
  });

  it('draws nothing while the uncommitted changes are selected: they are the Changes panel’s', async () => {
    repo.select({ kind: 'work' });
    show(CommitColumn, { projectId: ATLAS, repo });
    await settle();
    const pane = $('[data-git-column]');
    expect(pane.dataset.measure).toBe('git-commits');
    expect(pane.childElementCount).toBe(0);
    expect(document.querySelector('[data-git-pane], [data-git-column-head]')).toBeNull();
  });

  it('has a stash’s Apply and Pop, Pop the main button, and its menu with Drop', async () => {
    const stash = repo.refs?.stashes[0];
    if (!stash) throw new Error('no stash');
    show(CommitColumn, { projectId: ATLAS, repo });
    repo.select({ kind: 'stash', oid: stash.oid });
    await repo.needCommit(stash.oid);
    await vi.waitFor(() => expect(words($('[data-git-column-head] [data-cut-text]'))).toBe('Stash'));
    const acts = all(
      '[data-git-column-head] [data-git-stash-act], [data-git-column-head] [data-git-column-more]',
    );
    expect(acts.map((b) => b.dataset.gitStashAct ?? 'more')).toEqual(['apply', 'pop', 'more']);
    expect(words($('[data-git-stash-act="apply"]'))).toBe('Apply');
    expect(words($('[data-git-stash-act="pop"]'))).toBe('Pop');
    expect($('[data-git-stash-act="pop"]').className).toContain('bg-primary');
    expect($('[data-git-stash-act="apply"]').className).not.toContain('bg-primary');
    await click('[data-git-column-more]');
    expect(items()).toEqual(expect.arrayContaining(['Pop', 'Apply', 'Drop']));
    await press('Escape');
    const act = vi.spyOn(repo, 'act').mockResolvedValue(null);
    await click('[data-git-stash-act="pop"]');
    expect(act).toHaveBeenCalledWith({ op: 'stashPop', oid: stash.oid });
  });

  it('says how many commits are picked, with what applies to all of them in its menu', async () => {
    const ids = repo.graph.commits
      .filter((c) => !c.stash)
      .slice(1, 3)
      .map((c) => c.id);
    show(CommitColumn, { projectId: ATLAS, repo });
    repo.select({ kind: 'commits', ids, id: ids[0] ?? '', anchor: ids[0] ?? '' });
    await Promise.all(ids.map((id) => repo.needCommit(id)));
    await vi.waitFor(() => expect(words($('[data-git-column-head] [data-cut-text]'))).toBe('2 commits'));
    expect(document.querySelector('[data-git-column-head] [data-git-hash]')).toBeNull();
    await click('[data-git-column-more]');
    expect(items()).toContain('Copy hashes');
  });

  it('is the head of a pane that closes what scrolls under it', async () => {
    const commit = repo.graph.commits.find((c) => !c.stash && c.parents.length === 1);
    if (!commit) throw new Error('no commit');
    show(CommitColumn, { projectId: ATLAS, repo });
    repo.show(commit.id);
    await repo.needCommit(commit.id);
    await settle();
    const pane = $('[data-git-column]');
    expect(pane.hasAttribute('data-pane')).toBe(true);
    await scroll($('[data-git-details]'), 30);
    expect(pane.hasAttribute('data-scrolled')).toBe(true);
    await scroll($('[data-git-details]'), 0);
    expect(pane.hasAttribute('data-scrolled')).toBe(false);
  });
});

describe('the graph pane’s head', () => {
  const tools = () => all('[data-git-toolbar] [role="toolbar"] button');

  it('is one toolbar of icons in groups parted by hairlines from its start, Filters and Find at its end: one Tab stop', async () => {
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    expect(all('[data-git-toolbar] [role="toolbar"]')).toHaveLength(1);
    expect(tools().map((b) => b.dataset.gitTool)).toEqual([
      'fetch',
      'pull',
      'push',
      'branch',
      'stash',
      'pop',
      'undo',
      'redo',
      'filters',
      'find',
    ]);
    // Each group its tools 2 px apart, a hairline between two groups; Filters and Find at the end.
    const bar = $('[data-git-toolbar] [role="toolbar"]');
    expect(
      [...bar.children].map((el) =>
        el.getAttribute('role') === 'separator'
          ? '|'
          : `${el.getAttribute('data-git-tools')} ${el.querySelectorAll('button').length}`,
      ),
    ).toEqual(['fetch 3', '|', 'branch 3', '|', 'undo 2', 'find 2']);
    expect(
      all('[data-git-toolbar] [role="separator"]').map((r) => r.getAttribute('aria-orientation')),
    ).toEqual(['vertical', 'vertical']);
    expect($('[data-git-tools="find"]').className).toMatch(/\bml-auto\b/u);
    expect($('[data-git-tools="fetch"]').className).toContain('gap-0.5');
    // No words: each an icon 32 square named by its label, no count over it (Push has two to send).
    expect(tools().map((b) => words(b))).toEqual(['', '', '', '', '', '', '', '', '', '']);
    expect(tools().map((b) => b.getAttribute('aria-label'))).toEqual([
      'Fetch',
      'Pull',
      'Push',
      'Branch',
      'Stash',
      'Pop',
      'Undo',
      'Redo',
      'Filters',
      'Find',
    ]);
    expect(
      tools().every((b) => /\bsize-control-md\b/u.test(b.className) && b.querySelector('svg') !== null),
    ).toBe(true);
    // One repository: nothing to pick at its start; the branch is the right column's head's.
    expect(
      document.querySelector(
        '[data-git-toolbar] :is([data-git-where], [data-git-repository], [data-git-branch])',
      ),
    ).toBeNull();
    expect(tools().filter((b) => b.tabIndex === 0)).toHaveLength(1);
    const enabled = tools().find((b) => !b.hasAttribute('disabled'));
    enabled?.focus();
    await press('End');
    expect(document.activeElement?.getAttribute('data-git-tool')).toBe('find');
    expect(
      tools()
        .filter((b) => b.tabIndex === 0)
        .map((b) => b.dataset.gitTool),
    ).toEqual(['find']);
    await press('Home');
    expect(document.activeElement?.getAttribute('data-git-tool')).toBe('fetch');
  });

  it('says each tool in its tooltip: its name, what it does, its keys', async () => {
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    const tip = (id: string) => {
      const b = $(`[data-git-toolbar] [data-git-tool="${id}"]`);
      return [b.dataset.tip, b.dataset.tipNote, b.dataset.tipKeys?.split('\n')];
    };
    expect(tip('push')).toEqual(['Push', '2 commits to push to origin/main', undefined]);
    expect(tip('fetch')).toEqual(['Fetch from origin', undefined, undefined]);
    expect(tip('undo')[2]).toEqual(['Ctrl', 'Z']);
    expect(tip('redo')[2]).toEqual(['Ctrl', 'Shift', 'Z']);
    expect(tip('filters')).toEqual([
      'Filters',
      'Branches, pull requests, worktrees, stashes and tags',
      ['Alt', 'F'],
    ]);
    // Where what it does names it, that alone.
    expect(tip('find')).toEqual(['Find commits and filter the graph', undefined, ['Ctrl', 'F']]);
  });

  it('dims a tool that cannot run, its reason its tooltip; a running one is a spinner a click stops', async () => {
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    const tool = (id: string) => $(`[data-git-toolbar] [data-git-tool="${id}"]`);
    // Nothing to stash: off in the words of what is off, its reason its tooltip.
    const detail = repo.detail;
    if (!detail) throw new Error('no detail');
    repo.detail = { ...detail, brief: { ...detail.brief, changed: false } };
    onTestFinished(() => {
      repo.detail = detail;
    });
    await settle();
    const stash = tool('stash');
    expect([stash.getAttribute('aria-disabled'), stash.dataset.tip]).toEqual(['true', 'Nothing to stash']);
    expect(stash.className).toMatch(/data-why:text-disabled/u);
    // A fetch that runs: the spinner in the icon's place, its tooltip Cancel; a click stops it.
    const run = new RunningOp({ op: 'fetch' });
    run.id = 7;
    run.cancellable = true;
    repo.running = [run];
    onTestFinished(() => {
      repo.running = [];
    });
    await settle();
    const fetch = tool('fetch');
    expect([fetch.querySelector('.spinner') !== null, fetch.querySelector('svg')]).toEqual([true, null]);
    expect([fetch.getAttribute('aria-label'), fetch.dataset.tip]).toEqual(['Fetch: Cancel', 'Cancel']);
    const cancel = vi.spyOn(gitOps, 'cancel').mockResolvedValue();
    onTestFinished(() => cancel.mockRestore());
    fetch.click();
    expect(cancel).toHaveBeenCalledWith(run);
  });

  /** The Git tab on screen, its right column showing `pane` (null: closed), until the test ends. */
  function besideColumn(pane: 'changes' | 'commit' | null) {
    layout.openGit(ATLAS);
    if (pane === null) layout.closePanel();
    else layout.showColumn(pane);
    onTestFinished(() => {
      layout.forceClose([layout.active.id]);
      layout.column = DEFAULT_COLUMN;
    });
  }

  /** What a tool shows besides its icon: its words and every element that is not the icon. */
  const marks = (tool: HTMLElement) => [
    tool.textContent?.trim() ?? '',
    [...tool.querySelectorAll('*')].filter((el) => !el.closest('svg')).length,
  ];

  it('has no count, dot or mark on a tool and fills no button: the tooltip says what is to send', async () => {
    repo.select({ kind: 'work' });
    besideColumn('changes');
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    // Two commits to push: Push says it in its tooltip alone.
    const push = $('[data-git-toolbar] [data-git-tool="push"]');
    expect(push.dataset.tipNote ?? push.dataset.tip).toMatch(/2 commits/u);
    for (const tool of tools())
      expect([tool.dataset.gitTool, ...marks(tool)]).toEqual([tool.dataset.gitTool, '', 0]);
    expect($('[data-git-toolbar]').querySelector('[data-git-due], .badge, .dot')).toBeNull();
    // Ghosts in the muted words; no hue, and no filled button whether a Commit can run beside it or not.
    expect($('[data-git-toolbar] [data-git-tool="pull"]').className).toMatch(/\btext-muted\b/u);
    const filled = () =>
      $('[data-git-toolbar]').innerHTML.match(/bg-primary|glass-ink|text-ok|text-attention/u);
    expect(filled()).toBeNull();
    repo.draft = 'Update the README';
    await settle();
    expect(filled()).toBeNull();
  });

  it('has no count on Pull or Push while behind and ahead: only their icons', async () => {
    await cleanup();
    stop();
    await installDevMocks('ref,git-behind');
    await git.ensure(ATLAS);
    const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
    const behind = view ? git.repo(view.id) : undefined;
    if (!behind) throw new Error('no atlas');
    stop = behind.look('tab');
    await behind.refresh();
    show(GitToolbar, { projectId: ATLAS, repo: behind });
    await settle();
    for (const id of ['pull', 'push'])
      expect(marks($(`[data-git-toolbar] [data-git-tool="${id}"]`))).toEqual(['', 0]);
    expect($('[data-git-toolbar]').querySelector('[data-git-due]')).toBeNull();
  });

  it('folds the history, then what makes, into a menu after the sync tools as its room runs short', async () => {
    let room = 2000;
    const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.matches('[data-git-toolbar] [role="toolbar"]') ? room : (client?.get?.call(this) ?? 0);
      },
    });
    onTestFinished(() => {
      if (client) Object.defineProperty(HTMLElement.prototype, 'clientWidth', client);
    });
    measureCuts(() => room);
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    const shown = () => tools().map((b) => b.dataset.gitTool);
    const at = async (px: number) => {
      room = px;
      await resizeCuts(() => px);
    };
    expect(shown()).toEqual([
      'fetch',
      'pull',
      'push',
      'branch',
      'stash',
      'pop',
      'undo',
      'redo',
      'filters',
      'find',
    ]);
    // Every tool 32 and 2 apart, 17 for a hairline and its air, 12 before Filters and Find: 378.
    await at(378);
    expect(document.querySelector('[data-git-tool="more"]')).toBeNull();
    await at(377);
    expect(shown()).toEqual(['fetch', 'pull', 'push', 'branch', 'stash', 'pop', 'more', 'filters', 'find']);
    // After a hairline of its own.
    expect($('[data-git-tool="more"]').previousElementSibling?.getAttribute('role')).toBe('separator');
    await at(300);
    expect(shown()).toEqual(['fetch', 'pull', 'push', 'more', 'filters', 'find']);
    $('[data-git-tool="more"]').click();
    await settle();
    expect(all('[role="menuitem"]').map((m) => words(m))).toEqual([
      'Branch',
      'Stash',
      'Pop',
      'Undo Ctrl Z',
      'Redo Ctrl Shift Z',
    ]);
    await press('Escape');
    // Never the sync tools: shorter still, the head stays as it is.
    await at(150);
    expect(shown()).toEqual(['fetch', 'pull', 'push', 'more', 'filters', 'find']);
    await at(2000);
    expect(shown()).toEqual([
      'fetch',
      'pull',
      'push',
      'branch',
      'stash',
      'pop',
      'undo',
      'redo',
      'filters',
      'find',
    ]);
  });

  it('has Find an icon at the end, no count over it, which opens Find as the head’s row', async () => {
    onTestFinished(() => repo.find.close());
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    const find = $('[data-git-toolbar] [data-git-tool="find"]');
    expect([find.getAttribute('aria-label'), find.parentElement?.lastElementChild]).toEqual(['Find', find]);
    expect(find.previousElementSibling).toBe($('[data-git-tool="filters"]'));
    expect(marks(find)).toEqual(['', 0]);
    expect(find.dataset.tip).toBe('Find commits and filter the graph');
    find.click();
    await settle();
    // The tools out of sight under Find's row; what filters is a chip in it.
    expect($('[data-git-tools-away]').contains(find)).toBe(true);
    repo.find.byAuthor('Kim', 'k.kim@work.example');
    await settle();
    expect($('[data-find-bar] button[data-find-chip="author"]').getAttribute('aria-label')).toBe(
      'Author: Kim',
    );
  });

  it('has Filters latched while the refs show, which branches are in Solo in its tooltip and no count', async () => {
    onTestFinished(() => {
      repo.focus = null;
      gitUi.refs = null;
    });
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    const filters = $('[data-git-toolbar] [data-git-tool="filters"]');
    repo.focus = { mode: 'solo', names: ['local main', 'local task/git-hunks'] };
    await settle();
    expect(marks(filters)).toEqual(['', 0]);
    expect(filters.dataset.tipNote ?? filters.dataset.tip).toMatch(/main/u);
    await click(filters);
    expect([filters.getAttribute('aria-pressed'), filters.getAttribute('aria-expanded')]).toEqual([
      'true',
      'true',
    ]);
    // Its groups, Show all after them while some are in Solo; the local ones beside their row.
    expect(document.querySelector('[data-git-refs-pop] [data-git-refs-all]')).not.toBeNull();
    await click('[data-git-refs-group="local"]');
    expect(document.querySelector('[data-git-refs-side="local"] [data-ref-focus="solo"]')).not.toBeNull();
  });

  it('opens Filters as the mouse’s button goes down, as the branch’s step, and with ArrowDown', async () => {
    onTestFinished(() => {
      gitUi.refs = null;
    });
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    const filters = $('[data-git-toolbar] [data-git-tool="filters"]');
    const down = () =>
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' });
    const clickOf = () => new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
    // The press opens it, the focus in its filter; the click of that press does nothing more.
    filters.dispatchEvent(down());
    await settle();
    expect(gitUi.refs).toBe(repo.id);
    expect(document.activeElement?.closest('[data-git-refs-pop]')).not.toBeNull();
    filters.dispatchEvent(clickOf());
    await settle();
    expect(gitUi.refs).toBe(repo.id);
    // The next press closes it.
    filters.dispatchEvent(down());
    filters.dispatchEvent(clickOf());
    await settle();
    expect(gitUi.refs).toBeNull();
    // A click of no press (a key's) still opens and closes it.
    filters.click();
    await settle();
    expect(gitUi.refs).toBe(repo.id);
    filters.click();
    await settle();
    expect(gitUi.refs).toBeNull();
    // ArrowDown opens it from the keys, and does not close it.
    filters.focus();
    await press('ArrowDown');
    expect(gitUi.refs).toBe(repo.id);
    await press('ArrowDown');
    expect(gitUi.refs).toBe(repo.id);
  });

  it('is one panel: its find line with the focus, the groups a quiet rail beside the chosen one’s list; a press or the rail’s arrows switch it at once, → and ← go between them', async () => {
    onTestFinished(() => {
      gitUi.refs = null;
    });
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    await click('[data-git-toolbar] [data-git-tool="filters"]');
    const pop = $('[data-git-refs-pop]');
    // One popover, no second one beside it: the rail and the list in it.
    expect(all('[data-overlay="popover"]')).toHaveLength(1);
    const groups = () => all('[data-git-refs-pop] [data-git-refs-group]').map((r) => r.dataset.gitRefsGroup);
    expect(groups()).toEqual(['local', 'remote', 'prs', 'worktrees', 'stashes', 'tags']);
    const tab = (id: string) => $(`[data-git-refs-group="${id}"]`);
    // Short names, how many each holds; the chosen one in ink on the selected ground, the others muted.
    expect(all('[data-git-refs-group]').map((g) => words(g))).toEqual([
      'Local 4',
      'Remote 2',
      'Pull requests 2',
      'Worktrees 2',
      'Stashes 1',
      'Tags 1',
    ]);
    expect([tab('local').getAttribute('role'), tab('local').getAttribute('aria-selected')]).toEqual([
      'tab',
      'true',
    ]);
    expect(tab('local').className).toContain('bg-selected');
    expect(tab('local').className).not.toContain('row-chosen');
    expect(tab('remote').className).toContain('text-muted');
    const list = () => pop.querySelector<HTMLElement>('[data-git-refs-side]')?.dataset.gitRefsSide;
    expect(list()).toBe('local');
    // Its find line has the focus: typing goes there. Its + makes what the chosen group holds.
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(pop.querySelector('[data-git-refs-head] input')),
    );
    expect(pop.querySelector('[data-git-refs-head] [data-git-refs-create]')?.getAttribute('aria-label')).toBe(
      'New branch…',
    );
    // ↓ goes into the list, ← from it to the rail; the rail's arrows show each group at once.
    await press('ArrowDown');
    expect(document.activeElement?.getAttribute('role')).toBe('listbox');
    await press('ArrowLeft');
    expect(document.activeElement).toBe(tab('local'));
    await press('ArrowDown');
    expect([document.activeElement, list()]).toEqual([tab('remote'), 'remote']);
    expect(
      all('[data-git-refs-side] [data-ref-row]').every((r) => r.dataset.refRow?.startsWith('remote ')),
    ).toBe(true);
    // A remote's branches under its name, each its own name alone.
    expect(all('[data-git-refs-side] [data-ref-remote]').map((r) => r.dataset.refRemote)).toEqual(['origin']);
    expect(words($('[data-ref-row="remote origin/main"] [data-ref-body]'))).toBe('main');
    expect(pop.querySelector('[data-git-refs-create]')?.getAttribute('aria-label')).toBe('Add a remote…');
    // → goes into its list; typing in the list goes to the filter.
    await press('ArrowRight');
    expect(document.activeElement?.closest('[data-git-refs-side="remote"]')).not.toBeNull();
    // The pointer passing over a group shows nothing, however long it rests; a press shows it.
    vi.useFakeTimers();
    try {
      tab('tags').dispatchEvent(new PointerEvent('pointerenter'));
      vi.advanceTimersByTime(400);
    } finally {
      vi.useRealTimers();
    }
    await settle();
    expect(list()).toBe('remote');
    await click(tab('stashes'));
    expect(list()).toBe('stashes');
    // Stashes are not made by name: no +.
    expect(pop.querySelector('[data-git-refs-create]')).toBeNull();
    // As high whatever group shows: ten rows of a menu, however few it holds.
    const body = $('[data-git-refs-body]').style.height;
    expect(body).toBe('334px');
    await click(tab('local'));
    expect([list(), $('[data-git-refs-body]').style.height]).toEqual(['local', body]);
    // Esc closes it.
    await press('Escape');
    expect(gitUi.refs).toBeNull();
  });

  it('finds in every group at once: each group’s matches under its heading, the rail how many match; a press narrows it to a group', async () => {
    onTestFinished(() => {
      gitUi.refs = null;
    });
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    await click('[data-git-toolbar] [data-git-tool="filters"]');
    const field = $('[data-git-refs-pop] [data-git-refs-head] input') as HTMLInputElement;
    const type = async (text: string) => {
      field.value = text;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    };
    const figure = (id: string) => $(`[data-git-refs-group="${id}"] [data-row-count]`).textContent?.trim();
    const shown = () => $('[data-git-refs-side]').dataset.gitRefsSide;
    const headed = () => all('[data-git-refs-side] [data-ref-head]').map((h) => words(h));
    await type('usage');
    expect([figure('local'), figure('remote'), figure('tags')]).toEqual(['1', '1', '0']);
    // Every group's, none chosen; a group with none faint.
    expect(shown()).toBe('all');
    expect(all('[data-git-refs-group][aria-selected="true"]')).toHaveLength(0);
    expect($('[data-git-refs-group="tags"]').className).toContain('disabled-ink');
    expect(headed()).toEqual(['Local 1', 'Remote 1', 'Pull requests 1']);
    // What is typed is bold where it stands; a remote's branch has its remote's name before it, muted.
    const remote = $('[data-ref-row="remote origin/task/usage-ring"] [data-ref-body]');
    expect(words(remote)).toBe('origin/task/usage-ring');
    expect(remote.querySelector('.font-semibold')?.textContent).toBe('usage');
    expect(remote.querySelector('.text-muted')?.textContent).toBe('origin/');
    // A press on a group narrows it to that group's; a second, every group's again.
    await click('[data-git-refs-group="remote"]');
    expect([shown(), $('[data-git-refs-group="remote"]').getAttribute('aria-selected')]).toEqual([
      'remote',
      'true',
    ]);
    await click('[data-git-refs-group="remote"]');
    expect(shown()).toBe('all');
    // Cleared, the chosen group (the one pressed last) is back.
    await type('');
    expect(shown()).toBe('remote');
    // Nothing anywhere: it says so, and offers to search the commits.
    await type('zzz-none');
    expect(document.querySelector('[data-git-refs-side] [data-find-search-commits]')).not.toBeNull();
    expect(all('[data-git-refs-group]').every((g) => g.className.includes('disabled-ink'))).toBe(true);
  });
});

describe('the repository at the start of the graph’s head', () => {
  const tools = () => all('[data-git-toolbar] [role="toolbar"] button');
  const parts = () =>
    [
      ...$('[data-git-toolbar] [role="toolbar"]').querySelectorAll(
        '[data-git-repository], [data-git-tool], [role="separator"]',
      ),
    ].map((el) =>
      el.hasAttribute('data-git-repository')
        ? `repo ${words(el)}`
        : el.getAttribute('role') === 'separator'
          ? '|'
          : ((el as HTMLElement).dataset.gitTool ?? ''),
    );
  /** The project's six repositories, atlas shown. */
  async function several(): Promise<RepoState> {
    await installDevMocks('ref,git-repos');
    await git.rescan(ATLAS);
    const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
    const shown = view ? git.repo(view.id) : undefined;
    if (!view || !shown) throw new Error('no atlas');
    git.pick(ATLAS, view.id);
    await shown.refresh();
    return shown;
  }

  it('is a picker of the project’s repositories, its one control with a word, a hairline after it, the one Tab stop', async () => {
    const shown = await several();
    show(GitToolbar, { projectId: ATLAS, repo: shown });
    await settle();
    expect(parts().slice(0, 3)).toEqual(['repo atlas', '|', 'fetch']);
    const button = $('[data-git-toolbar] [data-git-repository="picker"]');
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('aria-label')).toBe('Repository: atlas');
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    // Its own sign, not the branch's or Git's; a chevron; no branch in it.
    expect(button.querySelector('svg.lucide-book-bookmark')).not.toBeNull();
    expect(button.querySelector('svg.lucide-chevron-down')).not.toBeNull();
    expect(words(button)).toBe('atlas');
    // One Tab stop for the head, the repository first; the arrows go on to the tools.
    expect(tools().filter((b) => b.tabIndex === 0)).toEqual([button]);
    button.focus();
    await press('ArrowRight');
    expect(document.activeElement?.getAttribute('data-git-tool')).toBe('fetch');
    await press('Home');
    expect(document.activeElement).toBe(button);
  });

  it('lists the repositories by their names alone, a second line only for what is wrong; a pick opens its tab', async () => {
    const shown = await several();
    layout.openGit(ATLAS);
    await settle();
    onTestFinished(() => {
      git.pick(ATLAS, shown.view.id);
      layout.forceClose(layout.tabs.filter((t) => t.kind === 'git').map((t) => t.id));
    });
    show(GitToolbar, { projectId: ATLAS, repo: shown });
    await settle();
    await click('[data-git-toolbar] [data-git-repository="picker"]');
    const rows = () => all('[data-overlay="menu"] [role="menuitemradio"]');
    expect(rows().map((r) => words(r))).toEqual([
      'atlas',
      'web',
      'docs-site',
      'billing-sdk',
      'proto',
      'infra Sign in to GitLab',
    ]);
    expect(rows()[0]?.getAttribute('aria-checked')).toBe('true');
    expect(rows().every((r) => r.querySelector('svg.lucide-book-bookmark') !== null)).toBe(true);
    await click(rows().find((r) => r.textContent?.includes('web')) as HTMLElement);
    await settle();
    expect(git.view(ATLAS, 'tab')?.name).toBe('web');
    expect([layout.active.kind, layout.active.title]).toEqual(['git', 'web']);
  });

  it('is not there with one repository, nothing to pick: the tab names it', async () => {
    await git.rescan(ATLAS);
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    expect(document.querySelector('[data-git-toolbar] [data-git-repository]')).toBeNull();
  });

  it('keeps its whole name while the tools fold, gives way to its sign, then the sync tools fold too', async () => {
    const shown = await several();
    let room = 2000;
    const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const offset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.matches('[data-git-toolbar] [role="toolbar"]') ? room : (client?.get?.call(this) ?? 0);
      },
    });
    // The repository with its whole name: 100 px.
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.matches('[data-git-repo-whole]') ? 100 : (offset?.get?.call(this) ?? 0);
      },
    });
    onTestFinished(() => {
      if (client) Object.defineProperty(HTMLElement.prototype, 'clientWidth', client);
      if (offset) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', offset);
    });
    measureCuts(() => room);
    show(GitToolbar, { projectId: ATLAS, repo: shown });
    await settle();
    const at = async (px: number) => {
      room = px;
      await resizeCuts(() => px);
    };
    const shownTools = () => tools().map((b) => b.dataset.gitTool ?? 'repo');
    const all10 = [
      'repo',
      'fetch',
      'pull',
      'push',
      'branch',
      'stash',
      'pop',
      'undo',
      'redo',
      'filters',
      'find',
    ];
    expect(shownTools()).toEqual(all10);
    // Every tool (378) and the repository with its hairline (117).
    await at(495);
    expect(shownTools()).toEqual(all10);
    await at(494);
    expect(shownTools()).toEqual([
      'repo',
      'fetch',
      'pull',
      'push',
      'branch',
      'stash',
      'pop',
      'more',
      'filters',
      'find',
    ]);
    // The sync tools, ⋯, Filters and Find (227) and the repository whole.
    await at(344);
    expect(shownTools()).toEqual(['repo', 'fetch', 'pull', 'push', 'more', 'filters', 'find']);
    // Then its name gives way: its sign and chevron with its hairline are 73.
    await at(300);
    expect(shownTools()).toEqual(['repo', 'fetch', 'pull', 'push', 'more', 'filters', 'find']);
    expect($('[data-git-tools="repository"]').style.maxWidth).toBe('calc(100% - 227px)');
    await at(299);
    expect(shownTools()).toEqual(['repo', 'more', 'filters', 'find']);
    // The ⋯ right after the repository's hairline: no second one.
    expect(parts().slice(0, 3)).toEqual(['repo atlas', '|', 'more']);
    $('[data-git-tool="more"]').click();
    await settle();
    expect(all('[role="menuitem"]').map((m) => words(m))).toEqual([
      'Fetch',
      'Pull',
      'Push',
      'Branch',
      'Stash',
      'Pop',
      'Undo Ctrl Z',
      'Redo Ctrl Shift Z',
    ]);
    await press('Escape');
  });

  it('is the head alone where the repository cannot be read, another one to pick', async () => {
    await several();
    show(GitToolbar, { projectId: ATLAS, repo: null });
    await settle();
    expect(document.querySelector('[data-git-toolbar] [role="toolbar"]')).toBeNull();
    const button = $('[data-git-toolbar] [data-git-where] [data-git-repository="picker"]');
    expect(words(button)).toBe('atlas');
  });
});

describe('Solo and Hide in Filters', () => {
  afterEach(() => {
    repo.focus = null;
    gitUi.refs = null;
  });

  it('has a branch’s switches over its row’s end, none on a tag’s; a press of one is its own, not the row’s', async () => {
    show(RefsList, { projectId: ATLAS, repo });
    await settle();
    const row = $('[data-ref-row="local task/git-hunks"]');
    const switches = row.querySelector<HTMLElement>('[data-ref-switches]');
    expect(switches?.getAttribute('aria-hidden')).toBe('true');
    expect(switches?.className).toContain('[clip-path:inset(50%)]');
    expect(all('[data-ref-row^="tag "] [data-ref-switches]')).toHaveLength(0);
    const solo = $('[data-ref-row="local task/git-hunks"] [data-ref-switch="solo"]');
    // No control of its own inside an option: the pointer's, the keys' Space in its tooltip.
    expect([solo.tagName, solo.hasAttribute('data-press'), solo.hasAttribute('data-on')]).toEqual([
      'SPAN',
      true,
      false,
    ]);
    expect(solo.dataset.tipKeys).toBe('Space');
    expect(row.querySelector('button, [tabindex="0"]')).toBeNull();
    const before = repo.ref;
    await click(solo);
    expect(repo.focus).toEqual({ mode: 'solo', names: ['local task/git-hunks'] });
    expect(repo.ref).toBe(before);
    expect($('[data-ref-row="local task/git-hunks"] [data-ref-switch="solo"]').hasAttribute('data-on')).toBe(
      true,
    );
    // A second adds to it; Hide drops the Solo for itself alone.
    await click('[data-ref-row="local main"] [data-ref-switch="solo"]');
    expect(repo.focus?.names).toEqual(['local task/git-hunks', 'local main']);
    await click('[data-ref-row="local main"] [data-ref-switch="hide"]');
    expect(repo.focus).toEqual({ mode: 'hide', names: ['local main'] });
    expect($('[data-ref-row="local main"]').querySelector('[data-ref-focus="hide"]')).not.toBeNull();
  });

  it('has Space and Shift+Space for the row the keys are at', async () => {
    show(RefsList, { projectId: ATLAS, repo });
    await settle();
    const list = $('[data-git-refs] [role="listbox"]');
    list.focus();
    await press('Home');
    const at =
      document.getElementById(list.getAttribute('aria-activedescendant') ?? '')?.dataset.refRow ?? '';
    await press(' ');
    expect(repo.focus).toEqual({ mode: 'solo', names: [at] });
    await press(' ');
    expect(repo.focus).toBeNull();
    await press(' ', { shiftKey: true });
    expect(repo.focus).toEqual({ mode: 'hide', names: [at] });
    // Not the filter's: typing still goes there.
    expect(document.activeElement).toBe(list);
  });

  it('says at the panel’s foot what filters the graph: each branch a chip whose × takes it out, and Show all', async () => {
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    await click('[data-git-toolbar] [data-git-tool="filters"]');
    expect(document.querySelector('[data-git-refs-focus]')).toBeNull();
    repo.focus = { mode: 'solo', names: ['local main', 'remote origin/main'] };
    await settle();
    const foot = $('[data-git-refs-pop] [data-git-refs-focus="solo"]');
    expect(all('[data-git-refs-focus-name]').map((c) => words(c))).toEqual(['main', 'origin/main']);
    expect(words(foot)).toMatch(/^Solo main origin\/main Show all$/u);
    // Its group's row in the rail is marked.
    expect($('[data-git-refs-group="local"] [data-git-refs-marked="solo"]').getAttribute('aria-label')).toBe(
      '1 in solo',
    );
    await click($('[data-git-refs-focus-name="local main"] button'));
    expect(repo.focus).toEqual({ mode: 'solo', names: ['remote origin/main'] });
    await click('[data-git-refs-focus] [data-git-refs-all]');
    expect(repo.focus).toBeNull();
    expect(document.querySelector('[data-git-refs-focus]')).toBeNull();
  });
});

describe('the panes', () => {
  it('of the refs has its find line and + over what scrolls, out of it', async () => {
    show(RefsPanel, { projectId: ATLAS, repo, ondone: () => {} });
    await settle();
    const panel = $('[data-git-refs-panel]');
    const head = panel.querySelector<HTMLElement>(':scope > [data-git-refs-head]');
    expect(head?.querySelector('input')).not.toBeNull();
    expect(head?.querySelector('[data-git-refs-create]')).not.toBeNull();
    // A line without a box: no field's border of its own, the head's line under it.
    expect(head?.querySelector('[data-field-box]')).toBeNull();
    expect(head?.className).toContain('border-b');
    const scroller = $('[data-git-refs] [data-menu-scroll]');
    expect(scroller.contains(head ?? null)).toBe(false);
    expect(head && head.compareDocumentPosition(scroller) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('of the graph has a ruled head row over its list, its edges the keys’, the same edges over the rows the pointer’s', async () => {
    // In a pane, as in the tab.
    document.body.setAttribute('data-pane', '');
    onTestFinished(() => document.body.removeAttribute('data-pane'));
    show(GraphView, { projectId: ATLAS, repo, visible: true });
    await vi.waitFor(() => expect(all('[data-git-row]').length).toBeGreaterThan(3));
    const head = $('[data-git-graph] [data-git-graph-head]');
    expect(head.hasAttribute('data-ruled')).toBe(true);
    // Out of what scrolls, over it.
    const rows = $('[data-git-rows]');
    expect(rows.contains(head)).toBe(false);
    expect(head.compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Who stands only in a wide table (not here: jsdom lays nothing out).
    expect(all('[data-git-graph-head] [data-column]').map((c) => c.dataset.column)).toEqual([
      'refs',
      'graph',
      'message',
      'when',
    ]);
    expect(all('[data-git-graph-head] [data-column]').map((c) => c.textContent?.trim())).toEqual([
      'Branch or tag',
      'Graph',
      'Message',
      'When',
    ]);
    const keys = all('[data-git-graph-head] [data-column-resize]');
    expect(keys.map((e) => e.dataset.columnResize)).toEqual(['refs', 'graph', 'when']);
    expect(keys.every((e) => e.tabIndex === 0)).toBe(true);
    const edges = $('[data-git-graph] [data-column-edges]');
    expect(edges.className).toContain('absolute');
    expect(edges.className).toContain('pointer-events-none');
    const pointer = all('[data-column-edges] [data-column-resize]');
    expect(pointer.map((e) => e.dataset.columnResize)).toEqual(['refs', 'graph', 'when']);
    expect(pointer.every((e) => e.getAttribute('tabindex') === '-1')).toBe(true);
    // The head's lines close the list at its top: scrolled, it marks no pane for a line of its own.
    await scroll(rows, 40);
    expect(document.body.hasAttribute('data-scrolled')).toBe(false);
  });
});

describe('the Git tab as a row of islands', () => {
  const tab = { id: 'git-atlas', kind: 'git', title: '', projectId: ATLAS };
  afterEach(() => {
    layout.contentWidth = 0;
  });

  /** The tab laid out `own` px wide, as the right panel beside it leaves it. */
  function wide(own: number) {
    const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.matches('[data-git-tab]') ? own : (client?.get?.call(this) ?? 0);
      },
    });
    onTestFinished(() => {
      if (client) Object.defineProperty(HTMLElement.prototype, 'clientWidth', client);
    });
  }

  it('draws the graph as its one island, the main one, its refs in the head’s Filters popover', async () => {
    layout.contentWidth = 1184;
    show(GitTab, { tab, visible: true });
    await vi.waitFor(() => expect(document.querySelector('[data-git-graph-island]')).not.toBeNull());
    const graph = $('[data-git-graph-island]');
    expect(graph.hasAttribute('data-island')).toBe(true);
    expect(graph.className).toContain('surface-sheet');
    expect(graph.className).not.toMatch(/\bborder-[lr]\b/u);
    // In the tab's tree, nothing fixed to the window.
    expect(graph.closest('[data-git-tab]')).not.toBeNull();
    expect(graph.className).not.toContain('fixed');
    // One island and nothing beside it: no refs, no edge; what the graph selects is the right
    // panel's, beside the tab.
    expect(graph.previousElementSibling).toBeNull();
    expect(graph.nextElementSibling).toBeNull();
    expect(document.querySelector('[data-git-refs], [data-island-gap], [data-git-edge]')).toBeNull();
    // The tab is the container its parts' widths ask, and keeps no width of refs.
    const root = $('[data-git-tab]');
    expect(root.className).toContain('@container/git');
    expect(root.style.getPropertyValue('--git-refs')).toBe('');
    // The graph's is the main one: the terminal stands in its foot, from the tab's start to its end.
    expect(graph.hasAttribute('data-island-main')).toBe(true);
    expect(islands.main).toEqual({ left: 0, right: 0 });
    // The refs open in a popover over the graph, the app's: out of the tab's tree.
    await vi.waitFor(() => expect(document.querySelector('[data-git-tool="filters"]')).not.toBeNull());
    await click('[data-git-tool="filters"]');
    const refs = $('[data-git-refs-groups]');
    expect(refs.closest('[data-git-tab]')).toBeNull();
    expect(refs.closest('[data-overlay="popover"]')?.hasAttribute('data-git-refs-pop')).toBe(true);
    expect($('[data-git-tool="filters"]').getAttribute('aria-expanded')).toBe('true');
    // Gone, the tab gives the main island's place back, and closes its popover.
    await cleanup();
    expect(islands.main).toEqual({ left: 0, right: 0 });
    gitUi.refs = null;
  });

  it('says nothing of the row while its tab is hidden', async () => {
    layout.contentWidth = 1184;
    show(GitTab, { tab, visible: false });
    await vi.waitFor(() => expect(document.querySelector('[data-git-graph-island]')).not.toBeNull());
    expect(islands.main).toEqual({ left: 0, right: 0 });
  });

  it('opens the branch menu by Alt+B and the refs by Alt+F, outside a field; again closes them', async () => {
    layout.contentWidth = 1184;
    show(GitTab, { tab, visible: true });
    await vi.waitFor(() => expect(document.querySelector('[data-git-rows]')).not.toBeNull());
    onTestFinished(() => {
      gitUi.branches = null;
      gitUi.refs = null;
    });
    /** Alt with a key, not AltGr (which the DOM here takes any Alt for). */
    const alt = async (code: string) => {
      const key = code.slice(3).toLowerCase();
      const event = new KeyboardEvent('keydown', {
        key,
        code,
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(event, 'getModifierState', { value: (name: string) => name === 'Alt' });
      (document.activeElement ?? document.body).dispatchEvent(event);
      await settle();
    };
    $('[data-git-rows]').focus();
    await alt('KeyB');
    await vi.waitFor(() => expect(document.querySelector('[data-git-branches]')).not.toBeNull());
    expect(gitUi.branches).toBe(repo.id);
    gitUi.branches = null;
    await vi.waitFor(() => expect(document.querySelector('[data-git-branches]')).toBeNull());
    $('[data-git-rows]').focus();
    await alt('KeyF');
    await vi.waitFor(() => expect(document.querySelector('[data-git-refs-pop]')).not.toBeNull());
    expect(gitUi.refs).toBe(repo.id);
    // Its filter has the focus: typing filters at once.
    await vi.waitFor(() =>
      expect(document.activeElement?.closest('[data-git-refs-pop] [data-git-refs-head]')).not.toBeNull(),
    );
    gitUi.refs = null;
    await settle();
    // Typed in a field it is the field's (⌥ types a letter on macOS).
    const field = document.createElement('input');
    $('[data-git-tab]').append(field);
    field.focus();
    await alt('KeyF');
    expect(gitUi.refs).toBeNull();
  });

  it('narrow, keeps its head’s Filters, and nothing under the graph in its island', async () => {
    layout.contentWidth = 1184;
    wide(520);
    show(GitTab, { tab, visible: true });
    await vi.waitFor(() => expect(document.querySelector('[data-git-graph-island]')).not.toBeNull());
    expect(islands.main).toEqual({ left: 0, right: 0 });
    expect($('[data-git-toolbar] [data-git-tool="filters"]').className).not.toMatch(
      /@max-\[\d+px\]\/git:hidden|(^|\s)hidden/u,
    );
    expect($('[data-git-graph-island]').querySelector('[data-git-column], [data-git-pane]')).toBeNull();
  });
});
