// The Git tab's pane heads in a DOM: the commit pane says what it shows and ends in what can be
// done with it (a commit's hash to copy, a stash's Apply and Pop, the menu its row has); the graph
// pane's head has no path of where it stands (the right column's head picks the repository), but
// every tool, the sync ones first, the one that is due with its word and count, filled until the
// commit pane's main button can run and then quieter, in no colour of its own, and Filters (the refs,
// in popovers of their groups) and Find, a field, at its end, one Tab stop with the arrows along
// them, their names as far as it has room;
// the graph and the commit pane are panes whose heads close what scrolls under them, the graph's
// under its ruled table head, whose edges are the keys' and those over its rows the pointer's; the
// refs' filter and + stand over what scrolls in their popover.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { gitUi } from '$lib/git/ui.svelte';
import { $, all, cleanup, click, measureCuts, press, resizeCuts, settle, show } from '../ui/dom';
import ColumnOf from './CommitColumn.svelte';
import GraphOf from './GraphView.svelte';
import RefsOf from './RefsList.svelte';
import ToolbarOf from './GitToolbar.svelte';
import TabOf from './GitTab.svelte';
import { islands } from '$lib/layout/island.svelte';
import { layout } from '$lib/stores';
import { DEFAULT_COLUMN } from '$lib/stores/layout.svelte';

type View = Component<Record<string, unknown>>;
const CommitColumn = ColumnOf as unknown as View;
const GraphView = GraphOf as unknown as View;
const RefsList = RefsOf as unknown as View;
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
    expect(items()).toEqual(expect.arrayContaining(['Check out', 'New branch here', 'Copy hash']));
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

  it('has the sync tools first, then Branch, Stash, Pop, Undo, Redo, and Filters and Find at its end: one toolbar, one Tab stop', async () => {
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
    // In groups parted by air, never a line; Filters and Find each a group of their own, together
    // pushed to the end.
    const groups = all('[data-git-toolbar] [data-git-tools]');
    expect(groups.map((g) => g.querySelectorAll('button').length)).toEqual([3, 3, 2, 1, 1]);
    expect($('[data-git-tools="filters"]').parentElement).toBe($('[data-git-tools="find"]').parentElement);
    expect($('[data-git-tools="find"]').parentElement?.className).toContain('ml-auto');
    expect($('[data-git-toolbar]').innerHTML).not.toMatch(/data-divider|border-l/u);
    // No path of where it stands: the right column's head picks the repository.
    expect(
      document.querySelector(
        '[data-git-toolbar] :is([data-git-where], [data-git-repository], [data-git-branch])',
      ),
    ).toBeNull();
    // With room every tool says its name; the due one its count as well, Find's field its name and
    // keys.
    expect(tools().map((b) => words(b))).toEqual([
      'Fetch',
      'Pull',
      'Push ↑2',
      'Branch',
      'Stash',
      'Pop',
      'Undo',
      'Redo',
      'Filters',
      'Find Ctrl F',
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

  it('has the due one filled while no Commit can run beside it, quieter once Changes shows one, in no colour of its own', async () => {
    repo.select({ kind: 'work' });
    besideColumn('changes');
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
    // Filled again while the column is closed, or shows anything else, whatever the graph selects.
    layout.closePanel();
    await settle();
    expect(due().className).toContain('bg-primary');
    layout.togglePanel('files');
    await settle();
    expect(due().className).toContain('bg-primary');
    layout.togglePanel('changes');
    repo.select({ kind: 'commit', id: repo.graph.commits[1]?.id ?? '' });
    await settle();
    expect(due().className).toContain('bg-control');
  });

  it('is quieter beside a stash’s Pop that can run in Commit details', async () => {
    const stash = repo.refs?.stashes[0];
    if (!stash) throw new Error('no stash');
    besideColumn('commit');
    show(GitToolbar, { projectId: ATLAS, repo });
    repo.select({ kind: 'stash', oid: stash.oid });
    await settle();
    expect($('[data-git-toolbar] [data-git-due]').className).toContain('bg-control');
    repo.select({ kind: 'commit', id: repo.graph.commits[1]?.id ?? '' });
    await settle();
    expect($('[data-git-toolbar] [data-git-due]').className).toContain('bg-primary');
    // Closed, the stash's Pop is not on screen.
    repo.select({ kind: 'stash', oid: stash.oid });
    layout.closePanel();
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

  it('says fewer names as its room runs short, Stash and Pop the longest, the due one and Find longer, then folds tools into a menu', async () => {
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
      ['fetch', 'pull', 'push', 'branch', 'stash', 'pop', 'undo', 'redo', 'filters', 'find'],
    ]);
    const find = () => $('[data-git-toolbar] [data-git-tool="find"]');
    expect(words(find())).toBe('Find Ctrl F');
    const at = async (px: number) => {
      room = px;
      await resizeCuts(() => px);
    };
    // A tool keeps its button as it gives up its name: the focus stays on it.
    const branch = $('[data-git-toolbar] [data-git-tool="branch"]');
    branch.focus();
    await at(700);
    expect(document.activeElement).toBe(branch);
    // Find's field narrower, its name without its keys.
    expect([tier(), names()]).toEqual(['1', ['pull', 'push', 'branch', 'stash', 'pop', 'filters', 'find']]);
    expect([words(find()), find().className]).toEqual(['Find', expect.stringContaining('w-[120px]')]);
    await at(500);
    expect([tier(), names()]).toEqual(['2', ['push', 'stash', 'pop', 'find']]);
    await at(450);
    expect([tier(), names()]).toEqual(['3', ['push', 'find']]);
    expect(words($('[data-git-toolbar] [data-git-due]'))).toBe('Push ↑2');
    await at(400);
    // Its icon and its count: the arrow is the icon's. Find its icon alone.
    expect([tier(), names(), words($('[data-git-toolbar] [data-git-due]'))]).toEqual(['4', [], '2']);
    expect(find().className).toContain('w-8');
    expect(document.querySelector('[data-git-tool="more"]')).toBeNull();
    // Shorter still, what makes and the history go into a menu after the sync tools, then the sync
    // tools that are not due and Filters: the due one and Find stay.
    const shown = () => tools().map((b) => b.dataset.gitTool);
    await at(300);
    expect([tier(), shown()]).toEqual(['5', ['fetch', 'pull', 'push', 'more', 'filters', 'find']]);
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
      'Filters Alt F',
    ]);
    await press('Escape');
    await at(2000);
    expect([tier(), shown()]).toEqual([
      '0',
      ['fetch', 'pull', 'push', 'branch', 'stash', 'pop', 'undo', 'redo', 'filters', 'find'],
    ]);
  });

  it('has Find drawn as a field, its count a figure in it, latched on while its popup shows', async () => {
    onTestFinished(() => repo.find.close());
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    const find = $('[data-git-toolbar] [data-git-tool="find"]');
    expect([find.getAttribute('aria-label'), find.className]).toEqual([
      'Find',
      expect.stringContaining('w-[200px]'),
    ]);
    expect(find.querySelector('kbd')).not.toBeNull();
    find.click();
    await settle();
    expect(find.getAttribute('aria-pressed')).toBe('true');
    const box = find.className;
    repo.find.byAuthor('Kim', 'k.kim@work.example');
    await settle();
    const figure = $('[data-git-toolbar] [data-git-tool="find"] [data-git-tool-badge]');
    expect(figure.textContent?.trim()).toBe('1');
    // In the field, after its name and before its keys: the field keeps its box, the head its tools.
    expect(figure.parentElement).toBe(find);
    const keys = find.querySelector('kbd');
    expect(
      keys !== null && figure.compareDocumentPosition(keys) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(find.className).toBe(box);
  });

  it('has Filters latched while the refs show, how many branches are in Solo or hidden in its pill', async () => {
    onTestFinished(() => {
      repo.focus = null;
      gitUi.refs = null;
    });
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    const filters = $('[data-git-toolbar] [data-git-tool="filters"]');
    expect(filters.querySelector('[data-git-tool-badge]')).toBeNull();
    repo.focus = { mode: 'solo', names: ['local main', 'local task/git-hunks'] };
    await settle();
    expect(filters.querySelector('[data-git-tool-badge]')?.textContent?.trim()).toBe('2');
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

  it('is one panel: its filter with the focus, the groups a rail beside the chosen one’s list; the rail’s arrows switch it at once, → and ← go between them', async () => {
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
    expect(words(tab('local'))).toMatch(/^Local branches \d+$/u);
    expect([tab('local').getAttribute('role'), tab('local').getAttribute('aria-selected')]).toEqual([
      'tab',
      'true',
    ]);
    const list = () => pop.querySelector<HTMLElement>('[data-git-refs-side]')?.dataset.gitRefsSide;
    expect(list()).toBe('local');
    // Its filter has the focus: typing goes there.
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(pop.querySelector('[data-git-refs-head] input')),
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
    // → goes into its list; typing in the list goes to the filter.
    await press('ArrowRight');
    expect(document.activeElement?.closest('[data-git-refs-side="remote"]')).not.toBeNull();
    // The pointer resting on a group a moment shows it; one that passes over shows nothing.
    vi.useFakeTimers();
    try {
      tab('tags').dispatchEvent(new PointerEvent('pointerenter'));
      vi.advanceTimersByTime(40);
      tab('tags').dispatchEvent(new PointerEvent('pointerleave'));
      tab('stashes').dispatchEvent(new PointerEvent('pointerenter'));
      vi.advanceTimersByTime(200);
    } finally {
      vi.useRealTimers();
    }
    await settle();
    expect(list()).toBe('stashes');
    // As high whatever group shows.
    const body = $('[data-git-refs-body]').style.height;
    await click(tab('local'));
    expect([list(), $('[data-git-refs-body]').style.height]).toEqual(['local', body]);
    // Esc closes it.
    await press('Escape');
    expect(gitUi.refs).toBeNull();
  });

  it('filters every group at once: the rail says how many match, and a group the filter leaves nothing gives way to one it leaves something', async () => {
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
    const tag = repo.refs?.tags[0]?.name ?? '';
    await type(tag);
    expect([figure('local'), figure('tags')]).toEqual(['0', '1']);
    // Local has none: the tags show, and Local is back once the filter is cleared.
    expect(shown()).toBe('tags');
    expect(all('[data-git-refs-side] [data-ref-row]').map((r) => r.dataset.refRow)).toEqual([`tag ${tag}`]);
    await type('');
    expect(shown()).toBe('local');
    // Nothing anywhere: the chosen group says so, and offers to search the commits.
    await type('zzz-none');
    expect([
      shown(),
      document.querySelector('[data-git-refs-side] [data-find-search-commits]') !== null,
    ]).toEqual(['local', true]);
  });
});

describe('the lab’s other designs of Filters', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-lab-gitfilters');
    gitUi.refs = null;
  });

  it('b: one list, each group its first rows and Show more till the keys or a press unfold it', async () => {
    document.documentElement.setAttribute('data-lab-gitfilters', 'b');
    await installDevMocks('ref,git-refs-many');
    await git.ensure(ATLAS);
    await repo.refresh(true);
    await repo.needRefs();
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    await click('[data-git-toolbar] [data-git-tool="filters"]');
    await vi.waitFor(() => expect(all('[data-git-refs-pop] [data-ref-group]').length).toBeGreaterThan(1));
    const drawn = (id: string) => all(`[data-ref-rows="${id}"] [data-ref-row]`).length;
    expect([drawn('local'), drawn('tags')]).toEqual([5, 5]);
    expect(words($('[data-ref-more="tags"]'))).toBe(`Show ${(repo.refs?.tags.length ?? 0) - 5} more`);
    await click('[data-ref-more="tags"]');
    expect(drawn('tags')).toBeGreaterThan(5);
    // The keys walk on past the first rows: the group unfolds under them.
    const list = $('[data-git-refs-pop] [role="listbox"]');
    list.focus();
    await press('Home');
    for (let i = 0; i < 6; i++) await press('ArrowDown');
    expect(drawn('local')).toBeGreaterThan(5);
    expect(document.querySelector('[data-ref-more="local"]')).toBeNull();
  });

  it('c: the groups as tabs over one list; ← and → in the list go from tab to tab', async () => {
    document.documentElement.setAttribute('data-lab-gitfilters', 'c');
    show(GitToolbar, { projectId: ATLAS, repo });
    await settle();
    await click('[data-git-toolbar] [data-git-tool="filters"]');
    const tabs = all('[data-git-refs-pop] [role="tab"]');
    expect(tabs.map((t) => words(t))).toEqual([
      'Local 4',
      'Remote 2',
      'PRs 2',
      'Worktrees 2',
      'Stashes 1',
      'Tags 1',
    ]);
    const shown = () => $('[data-git-refs-side]').dataset.gitRefsSide;
    expect(shown()).toBe('local');
    const list = $('[data-git-refs-pop] [role="listbox"]');
    list.focus();
    await press('ArrowRight');
    expect([shown(), document.activeElement]).toEqual(['remote', list]);
    // The keys at its first row, nothing selected for it.
    expect(document.getElementById(list.getAttribute('aria-activedescendant') ?? '')?.dataset.refRow).toBe(
      'remote origin/main',
    );
    await press('ArrowLeft');
    await press('ArrowLeft');
    expect(shown()).toBe('tags');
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
  it('of the refs has its filter and + over what scrolls, out of it', async () => {
    show(RefsList, { projectId: ATLAS, repo });
    await settle();
    const refs = $('[data-git-refs]');
    const head = refs.querySelector<HTMLElement>(':scope > [data-git-refs-head]');
    expect(head?.querySelector('input')).not.toBeNull();
    expect(head?.querySelector('[data-git-refs-create]')).not.toBeNull();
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
