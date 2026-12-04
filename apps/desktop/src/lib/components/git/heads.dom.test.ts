// The Git tab's pane heads in a DOM: the commit pane says what it shows and holds the sync tools,
// icons but the one that is due, which has its word and count, filled until a Commit can run and then
// quieter, in no colour of its own; the graph pane's head has every tool, the sync ones first, one
// Tab stop with the arrows along them, their names as far as it has room; the refs, the graph and the commit pane are panes whose heads close what scrolls under
// them; the graph has no head row, only the edges between its columns.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { $, all, cleanup, measureCuts, press, resizeCuts, settle, show } from '../ui/dom';
import ColumnOf from './CommitColumn.svelte';
import GraphOf from './GraphView.svelte';
import RefsOf from './RefsColumn.svelte';
import ToolbarOf from './GitToolbar.svelte';
import TabOf from './GitTab.svelte';
import PanelOf from './panel/ChangesPanel.svelte';
import { islands } from '$lib/layout/island.svelte';
import { layout } from '$lib/stores';

type View = Component<Record<string, unknown>>;
const CommitColumn = ColumnOf as unknown as View;
const GraphView = GraphOf as unknown as View;
const RefsColumn = RefsOf as unknown as View;
const GitToolbar = ToolbarOf as unknown as View;
const GitTab = TabOf as unknown as View;
const ChangesPanel = PanelOf as unknown as View;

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
  it('says what the pane shows, and the sync tools are icons but the one that is due: Push ↑2', async () => {
    show(CommitColumn, { projectId: ATLAS, repo });
    await settle();
    const head = $('[data-git-column-head]');
    expect(head.hasAttribute('data-pane-head')).toBe(true);
    expect(words(head.querySelector('[data-cut-text]'))).toBe('Changes');
    const tools = all('[data-git-sync] [data-git-tool]');
    expect(tools.map((b) => b.dataset.gitTool)).toEqual(['fetch', 'pull', 'push']);
    expect(tools.map((b) => b.getAttribute('aria-label'))).toEqual(['Fetch', 'Pull', 'Push']);
    // Only the due one has words, and its count in the words' colour.
    expect(tools.map((b) => words(b))).toEqual(['', '', 'Push ↑2']);
    expect($('[data-git-due]').dataset.gitTool).toBe('push');
    expect($('[data-git-due] [data-git-tool-count="push"]').className).not.toMatch(/text-/u);
    // No colour says that something is to be done.
    expect(head.innerHTML).not.toMatch(/text-ok|text-attention/u);
  });

  it('has the due one filled while no Commit can run, quieter once one can', async () => {
    show(CommitColumn, { projectId: ATLAS, repo });
    await settle();
    expect($('[data-git-due]').className).toContain('bg-primary');
    repo.draft = 'Update the README';
    await settle();
    expect($('[data-git-due]').className).not.toContain('bg-primary');
    expect($('[data-git-due]').className).toContain('bg-control');
  });

  it('has the due one quieter beside a stash’s Pop, the stash’s main button', async () => {
    const stash = repo.refs?.stashes[0];
    if (!stash) throw new Error('no stash');
    show(CommitColumn, { projectId: ATLAS, repo });
    repo.select({ kind: 'stash', oid: stash.oid });
    await repo.needCommit(stash.oid);
    await vi.waitFor(() => expect(words($('[data-git-column-head] [data-cut-text]'))).toBe('Stash'));
    await vi.waitFor(() => expect(document.querySelector('[data-git-stash-act="pop"]')).not.toBeNull());
    expect($('[data-git-stash-act="pop"]').className).toContain('bg-primary');
    expect($('[data-git-due]').className).not.toContain('bg-primary');
    expect($('[data-git-due]').className).toContain('bg-control');
  });

  it('says Commit while a commit shows, and the pane is one whose head closes what scrolls', async () => {
    const commit = repo.graph.commits.find((c) => !c.stash && c.parents.length === 1);
    if (!commit) throw new Error('no commit');
    show(CommitColumn, { projectId: ATLAS, repo });
    repo.show(commit.id);
    await repo.needCommit(commit.id);
    await settle();
    expect(words($('[data-git-column-head] [data-cut-text]'))).toBe('Commit');
    // The Commit it would make way for is not on screen: Push is the main button.
    expect($('[data-git-due]').className).toContain('bg-primary');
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

  it('has the sync tools first, then Branch, Stash, Pop, Undo, Redo, Find at its end: one toolbar, one Tab stop', async () => {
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
      'find',
    ]);
    // In groups parted by air, never a line.
    const groups = all('[data-git-toolbar] [data-git-tools]');
    expect(groups.map((g) => g.querySelectorAll('button').length)).toEqual([3, 3, 2, 1]);
    expect($('[data-git-toolbar]').innerHTML).not.toMatch(/data-divider|border-l/u);
    // With room every tool says its name; the due one its count as well, Find its name alone.
    expect(tools().map((b) => words(b))).toEqual([
      'Fetch',
      'Pull',
      'Push ↑2',
      'Branch',
      'Stash',
      'Pop',
      'Undo',
      'Redo',
      'Find',
    ]);
    expect($('[data-git-toolbar]').dataset.tier).toBe('0');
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

  it('has the due one filled while no Commit can run, quieter once one can, in no colour of its own', async () => {
    repo.select({ kind: 'work' });
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    const due = () => $('[data-git-toolbar] [data-git-due]');
    expect(due().dataset.gitTool).toBe('push');
    expect(due().className).toContain('bg-primary');
    expect($('[data-git-toolbar] [data-git-tool-count="push"]').className).not.toMatch(/text-/u);
    expect($('[data-git-toolbar]').innerHTML).not.toMatch(/text-ok|text-attention/u);
    repo.draft = 'Update the README';
    await settle();
    expect(due().className).not.toContain('bg-primary');
    expect(due().className).toContain('bg-control');
    // The others are ghosts: no ground of their own at rest.
    expect($('[data-git-toolbar] [data-git-tool="pull"]').className).toContain('glass-ghost');
  });

  it('is quieter beside a stash’s Pop that can run', async () => {
    const stash = repo.refs?.stashes[0];
    if (!stash) throw new Error('no stash');
    show(GitToolbar, { projectId: ATLAS, repo });
    repo.select({ kind: 'stash', oid: stash.oid });
    await settle();
    expect($('[data-git-toolbar] [data-git-due]').className).toContain('bg-control');
    repo.select({ kind: 'commit', id: repo.graph.commits[1]?.id ?? '' });
    await settle();
    expect($('[data-git-toolbar] [data-git-due]').className).toContain('bg-primary');
  });

  it('keeps Pull’s and Push’s counts when they are not due: after the name, or beside the icon', async () => {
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
    expect(words($('[data-git-toolbar] [data-git-due]'))).toBe('Pull ↓2');
    const push = $('[data-git-toolbar] [data-git-tool="push"]');
    expect(push.hasAttribute('data-git-due')).toBe(false);
    expect(words(push)).toBe('Push ↑2');
  });

  it('says fewer names as its room runs short, Stash and Pop the longest, the due one longer, then folds tools into a menu', async () => {
    // Laid out by its words: an icon 30 px, a name 7 px a letter more; groups 12 apart.
    let room = 2000;
    const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const offset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.matches('[data-git-toolbar]') ? room : (client?.get?.call(this) ?? 0);
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (!this.matches('[data-git-toolbar]')) return offset?.get?.call(this) ?? 0;
        if (this.style.width !== 'max-content') return room;
        const buttons = [...this.querySelectorAll('button')].filter((b) => !b.closest('.hidden'));
        return 16 + 4 * 12 + buttons.reduce((sum, b) => sum + 30 + words(b).length * 7, 0);
      },
    });
    onTestFinished(() => {
      if (client) Object.defineProperty(HTMLElement.prototype, 'clientWidth', client);
      if (offset) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', offset);
    });
    measureCuts(() => room);
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    const tier = () => $('[data-git-toolbar]').dataset.tier;
    const named = () => tools().filter((b) => words(b) !== '' && !/^\d+$/u.test(words(b)));
    const names = () => named().map((b) => b.dataset.gitTool);
    expect([tier(), names()]).toEqual([
      '0',
      ['fetch', 'pull', 'push', 'branch', 'stash', 'pop', 'undo', 'redo', 'find'],
    ]);
    const at = async (px: number) => {
      room = px;
      await resizeCuts(() => px);
    };
    // A tool keeps its button as it gives up its name: the focus stays on it.
    const branch = $('[data-git-toolbar] [data-git-tool="branch"]');
    branch.focus();
    await at(600);
    expect(document.activeElement).toBe(branch);
    expect([tier(), names()]).toEqual(['1', ['pull', 'push', 'branch', 'stash', 'pop']]);
    await at(480);
    expect([tier(), names()]).toEqual(['2', ['push', 'stash', 'pop']]);
    await at(400);
    expect([tier(), names()]).toEqual(['3', ['push']]);
    expect(words($('[data-git-toolbar] [data-git-due]'))).toBe('Push ↑2');
    await at(345);
    // Its icon and its count: the arrow is the icon's.
    expect([tier(), names(), words($('[data-git-toolbar] [data-git-due]'))]).toEqual(['4', [], '2']);
    expect(document.querySelector('[data-git-tool="more"]')).toBeNull();
    // Shorter still, what makes and the history go into a menu after the sync tools, then the sync
    // tools that are not due: the due one and Find stay.
    const shown = () => tools().map((b) => b.dataset.gitTool);
    await at(300);
    expect([tier(), shown()]).toEqual(['5', ['fetch', 'pull', 'push', 'more', 'find']]);
    await at(200);
    expect([tier(), shown()]).toEqual(['6', ['push', 'more', 'find']]);
    $('[data-git-tool="more"]').click();
    await settle();
    expect(all('[role="menuitem"]').map((m) => m.textContent?.replace(/\s+/gu, ' ').trim())).toEqual([
      'Fetch',
      'Pull',
      'Branch',
      'Stash',
      'Pop',
      'Undo Ctrl Z',
      'Redo Ctrl Shift Z',
    ]);
    await press('Escape');
    await at(2000);
    expect([tier(), shown()]).toEqual([
      '0',
      ['fetch', 'pull', 'push', 'branch', 'stash', 'pop', 'undo', 'redo', 'find'],
    ]);
  });

  it('has Find’s count in a pill after it, and Find latched on while its strip shows', async () => {
    onTestFinished(() => repo.find.close());
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    const find = $('[data-git-toolbar] [data-git-tool="find"]');
    find.click();
    await settle();
    expect(find.getAttribute('aria-pressed')).toBe('true');
    repo.find.byAuthor('Kim', 'k.kim@work.example');
    await settle();
    const pill = $('[data-git-toolbar] [data-git-tool="find"] [data-git-tool-badge]');
    expect(pill.textContent?.trim()).toBe('1');
    // After the icon and the name, inside the button: not at its corner.
    expect(pill.previousElementSibling?.textContent).toBe('Find');
    expect(getComputedStyle(pill).position).not.toBe('absolute');
  });

  it('leads with the branch’s switcher, which the tab shows only where the refs are hidden', async () => {
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    const branch = $('[data-git-toolbar] [data-git-branch]');
    // A container query of the tab hides it at its width.
    expect(branch.className).toContain('hidden');
    expect(branch.className).toContain('@max-[860px]/content:flex');
    expect(branch.getAttribute('aria-label')).toBe('Branch: main');
    // Its counts are Pull's and Push's, beside it.
    expect(words(branch)).toBe('main');
    branch.click();
    await settle();
    expect(branch.getAttribute('aria-expanded')).toBe('true');
  });

  it('has the repository first where there is one to choose, by its icon beside the branch', async () => {
    await cleanup();
    stop();
    await installDevMocks('ref,git-repos');
    await git.rescan(ATLAS);
    const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
    if (!view) throw new Error('no atlas');
    git.pick(ATLAS, view.id);
    const several = git.repo(view.id);
    if (!several) throw new Error('no atlas');
    stop = several.look('tab');
    await several.refresh();
    show(GitToolbar, { projectId: ATLAS, repo: several });
    await settle();
    const picker = $('[data-git-toolbar] [data-git-repository]');
    const branch = $('[data-git-toolbar] [data-git-branch]');
    expect(picker.compareDocumentPosition(branch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(picker.getAttribute('aria-label')).toBe('Repository: atlas');
    // Where the refs are hidden its name gives the branch the room; its tooltip says it.
    expect(picker.querySelector('[data-cut-text]')?.className).toContain('@max-[860px]/content:hidden');
    expect(words(branch)).toBe('main');
    expect(branch.querySelector('[data-sync]')).toBeNull();
  });
});

describe('the panes', () => {
  it('of the refs has its filter as its head, out of what scrolls', async () => {
    show(RefsColumn, { projectId: ATLAS, repo });
    await settle();
    const pane = $('[data-git-refs]');
    expect(pane.hasAttribute('data-pane')).toBe(true);
    const head = pane.querySelector<HTMLElement>(':scope > [data-pane-head]');
    expect(head?.querySelector('input')).not.toBeNull();
    const scroller = $('[data-git-refs-scroll]');
    expect(scroller.contains(head ?? null)).toBe(false);
    await scroll(scroller, 20);
    expect(pane.hasAttribute('data-scrolled')).toBe(true);
  });

  it('of the graph has no head row, its column edges over its whole list', async () => {
    show(GraphView, { projectId: ATLAS, repo, visible: true });
    await vi.waitFor(() => expect(all('[data-git-row]').length).toBeGreaterThan(3));
    expect(document.querySelector('[data-column-heads]')).toBeNull();
    const edges = $('[data-git-graph] [data-column-edges]');
    expect(edges.className).toContain('absolute');
    expect(edges.className).toContain('pointer-events-none');
    expect(all('[data-column-edges] [data-column-resize]').map((e) => e.dataset.columnResize)).toEqual([
      'refs',
      'graph',
      'when',
    ]);
  });
});

describe('the Changes panel’s Pull and Push', () => {
  it('are icons, Push with the number it sends beside its arrow, no second arrow', async () => {
    show(ChangesPanel, { context: { projectId: ATLAS, chat: null, checkout: null } });
    await vi.waitFor(() => expect(document.querySelector('[data-git-panel-tool="push"]')).not.toBeNull());
    await vi.waitFor(() => expect(words($('[data-git-panel-tool="push"]'))).toBe('2'));
    expect($('[data-git-panel-tool="push"] [data-git-tool-count="push"]').textContent).not.toContain('↑');
    expect(words($('[data-git-panel-tool="pull"]'))).toBe('');
    // The words are its name's and its tooltip's.
    expect($('[data-git-panel-tool="push"]').getAttribute('aria-label')).toBe('Push');
  });
});

describe('the Git tab as a row of islands', () => {
  const tab = { id: 'git-atlas', kind: 'git', title: '', projectId: ATLAS };
  afterEach(() => {
    layout.contentWidth = 0;
  });

  it('draws the graph and the commit pane as islands, the refs on the frame, the frame between them their edges', async () => {
    layout.contentWidth = 1184;
    show(GitTab, { tab, visible: true });
    await vi.waitFor(() => expect(document.querySelector('[data-git-column]')).not.toBeNull());
    const refs = $('[data-git-refs]');
    const graph = $('[data-git-graph-island]');
    const column = $('[data-git-column]');
    for (const island of [graph, column]) {
      expect(island.hasAttribute('data-island')).toBe(true);
      expect(island.className).toContain('surface-sheet');
    }
    // The refs, a list one walks through, stand on the frame as the side bar does: no island.
    expect(refs.hasAttribute('data-island')).toBe(false);
    expect(refs.hasAttribute('data-on-frame')).toBe(true);
    expect(refs.className).toContain('on-frame');
    expect(refs.className).not.toContain('surface-sheet');
    for (const part of [refs, graph, column]) {
      expect(part.className).not.toMatch(/\bborder-[lr]\b/u);
      // In the tab's tree, nothing fixed to the window.
      expect(part.closest('[data-git-tab]')).not.toBeNull();
      expect(part.className).not.toContain('fixed');
    }
    // One row: refs, the frame with its edge, the graph, the frame with its edge, the commit pane.
    expect(refs.nextElementSibling?.matches('[data-island-gap]')).toBe(true);
    expect(refs.nextElementSibling?.querySelector('[data-git-edge="refs"]')).not.toBeNull();
    expect(graph.previousElementSibling).toBe(refs.nextElementSibling);
    expect(column.previousElementSibling?.querySelector('[data-git-edge="column"]')).not.toBeNull();
    expect(graph.nextElementSibling).toBe(column.previousElementSibling);
    // The graph's is the main one: the terminal stands in its foot, between the other two.
    expect(graph.hasAttribute('data-island-main')).toBe(true);
    expect(islands.main).toEqual({ left: 228 + 8, right: 364 + 8 });
    // Gone, the tab gives the main island's place back.
    await cleanup();
    expect(islands.main).toEqual({ left: 0, right: 0 });
  });

  it('says nothing of the row while its tab is hidden', async () => {
    layout.contentWidth = 1184;
    show(GitTab, { tab, visible: false });
    await vi.waitFor(() => expect(document.querySelector('[data-git-column]')).not.toBeNull());
    expect(islands.main).toEqual({ left: 0, right: 0 });
  });

  it('narrow, has no refs; very narrow, the commit pane stands under the graph in its island', async () => {
    layout.contentWidth = 800;
    show(GitTab, { tab, visible: true });
    await vi.waitFor(() => expect(document.querySelector('[data-git-column]')).not.toBeNull());
    expect(islands.main.left).toBe(0);
    expect($('[data-git-column]').hasAttribute('data-island')).toBe(true);
    await cleanup();

    layout.contentWidth = 520;
    show(GitTab, { tab, visible: true });
    await vi.waitFor(() => expect(document.querySelector('[data-git-column]')).not.toBeNull());
    const column = $('[data-git-column]');
    expect(column.hasAttribute('data-island')).toBe(false);
    expect(column.closest('[data-git-graph-island]')).not.toBeNull();
    expect(islands.main).toEqual({ left: 0, right: 0 });
  });
});
