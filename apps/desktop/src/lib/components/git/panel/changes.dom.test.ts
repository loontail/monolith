// The Changes window in a DOM, one in every place of the right column: its head names the repository
// after its own name, the same chip inside Git and beside a chat, a picker of the project's
// repositories where there is a choice, and ends in ↗ (beside a chat) and ⋯; under it the changes and
// the commit, without a branch or sync row. Inside Git it shows the tab's checkout, a row's diff takes
// the graph's place, and what runs and the New branch popover are the tab's.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { GIT_HUNKS } from '$lib/dev/mocks/worktrees';
import { git } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { gitUi } from '$lib/git/ui.svelte';
import type { PanelChat } from '$lib/git/projects.svelte';
import { gitId } from '$lib/layout/strip';
import { app, layout } from '$lib/stores';
import { project as projectItem } from '$lib/testing';
import { $, all, cleanup, click, settle, show } from '../../ui/dom';
import { PANELS, type PanelContext } from '../../shell/registry';
import RemoteOf from '../dialogs/ChooseRemote.svelte';
import ActionsOf from './ChangesActions.svelte';
import PanelOf from './ChangesPanel.svelte';
import CrumbOf from './RepoCrumb.svelte';

type View = Component<Record<string, unknown>>;
const ChangesActions = ActionsOf as unknown as View;
const ChangesPanel = PanelOf as unknown as View;
const RepoCrumb = CrumbOf as unknown as View;
const ChooseRemote = RemoteOf as unknown as View;

const words = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/gu, ' ').trim() ?? '';
const context = (checkout: PanelChat | null = null): PanelContext => ({
  projectId: ATLAS,
  chat: null,
  session: null,
  checkout,
});
/** A chat of the project that runs in the git-hunks worktree. */
const inWorktree: PanelChat = { session: { id: 'done', projectId: ATLAS, worktreeId: GIT_HUNKS.id } };

/**
 * The project's repositories under the mocks' `flags`, listed again (the app's Git state is one for
 * every case); the first one listed, or the one `name`d, is picked and returned, read.
 */
async function project(flags = 'ref', name?: string): Promise<RepoState> {
  await installDevMocks(flags);
  await git.rescan(ATLAS);
  const views = git.project(ATLAS).repos;
  const view = name ? views.find((r) => r.name === name) : views[0];
  const repo = view ? git.repo(view.id) : undefined;
  if (!view || !repo) throw new Error(`no ${name ?? 'repository'}`);
  git.pick(ATLAS, view.id);
  await repo.refresh();
  return repo;
}

/** The Git tab is the tab on screen: the window stands beside it. */
async function inGit(): Promise<void> {
  layout.openGit(ATLAS);
  await settle();
  expect(layout.active.kind).toBe('git');
}

/** The window as the column draws it: its repository crumb, its actions and its body. */
function column(checkout: PanelChat | null = null): void {
  show(RepoCrumb, { context: context(checkout) });
  show(ChangesActions, { context: context(checkout) });
  show(ChangesPanel, { context: context(checkout) });
}

const crumb = () => document.querySelector<HTMLElement>('[data-git-repo-crumb]');
/** The repository's name in the crumb, without the chip's branch. */
const named = () => words(crumb()?.querySelector('[data-cut-text]'));
/** The rows of the window's lists, by their paths. */
const paths = () => all('[data-git-pane] [data-file-row]').map((row) => row.dataset.fileRow ?? '');

afterEach(async () => {
  gitUi.newBranch = null;
  await cleanup();
});

describe('the Changes window’s entry', () => {
  it('names the repository after the window’s name, over a view it scrolls under', () => {
    const entry = PANELS.find((p) => p.id === 'changes');
    expect(entry?.page).toBe(CrumbOf);
    expect(entry?.actions).toBe(ActionsOf);
    expect(entry?.over).toBe(true);
  });
});

describe('the repository in the head', () => {
  /** The menu's rows, each its name and its branch. */
  const rows = () => all('[data-overlay="menu"] [role^="menuitem"]');
  const SEVERAL = [
    'atlas main',
    'web main',
    'docs-site main',
    'billing-sdk fix/rounding',
    'proto v2.3.1',
    'infra Sign in to GitLab',
  ];

  it('is the chip without a chevron where there is one: words, its branch in its tooltip', async () => {
    await project();
    show(RepoCrumb, { context: context() });
    await settle();
    expect(crumb()?.dataset.gitRepoCrumb).toBe('plain');
    expect(words(crumb())).toBe('atlas main');
    expect(words(crumb()?.querySelector('[data-git-repo-branch]'))).toBe('main');
    expect(crumb()?.getAttribute('data-tip')).toBe('atlas · on main');
    expect(crumb()?.querySelector('svg.lucide-chevron-down')).toBeNull();
    // Not a control: nothing to press or to Tab to, and no slash before it.
    expect(crumb()?.querySelector('button')).toBeNull();
    expect(crumb()?.closest('button')).toBeNull();
    expect(crumb()?.tabIndex).toBe(-1);
    expect(document.querySelector('[data-crumb-sep]')).toBeNull();
  });

  it('is the chip without a chevron for the one nested repository of a folder that is none', async () => {
    await project('ref,git-nested=one');
    show(RepoCrumb, { context: context() });
    await settle();
    expect(crumb()?.dataset.gitRepoCrumb).toBe('plain');
    expect(named()).toBe('core');
  });

  it('names what a detached HEAD is at', async () => {
    const repo = await project('ref,git-detached');
    show(RepoCrumb, { context: context() });
    await settle();
    expect(crumb()?.getAttribute('data-tip')).toBe(`atlas · at ${repo.head?.label}`);
  });

  it('is a picker beside a chat where there are several, whose pick moves the Git tab too', async () => {
    await project('ref,git-repos');
    show(RepoCrumb, { context: context() });
    await settle();
    const picker = $('[data-git-repo-crumb="picker"]');
    expect(picker.hasAttribute('data-git-repository')).toBe(true);
    // The same chip, its chevron after the branch, no slash before it.
    expect(words(picker)).toBe('atlas main');
    expect(words(picker.querySelector('[data-git-repo-branch]'))).toBe('main');
    expect(picker.querySelector('svg.lucide-chevron-down')).not.toBeNull();
    expect(document.querySelector('[data-crumb-sep]')).toBeNull();
    expect(picker.getAttribute('data-tip')).toBe('atlas · on main');
    // The repository's sign: a worktree's folder is not this.
    expect(picker.querySelector('svg.lucide-folder-git-2')).toBeNull();
    await click(picker);
    // Each its name over its branch, or what is wrong with it.
    expect(rows().map((r) => words(r))).toEqual(SEVERAL);
    expect(rows()[0]?.getAttribute('aria-checked')).toBe('true');
    await click(rows().find((r) => r.textContent?.includes('web')) as HTMLElement);
    await settle();
    expect(git.view(ATLAS, 'panel', null)?.name).toBe('web');
    expect(git.view(ATLAS, 'tab')?.name).toBe('web');
  });

  it('is a picker for a chat in a worktree, the worktree’s folder before its name', async () => {
    await project('ref,git-worktree');
    show(RepoCrumb, { context: context(inWorktree) });
    await settle();
    const picker = $('[data-git-repo-crumb="picker"]');
    expect(words(picker)).toBe('git-hunks task/git-hunks');
    expect(picker.querySelector('svg.lucide-folder-git-2')).not.toBeNull();
  });

  it('inside Git follows the tab’s pick', async () => {
    await project('ref,git-repos');
    await inGit();
    show(RepoCrumb, { context: context() });
    await settle();
    expect(crumb()?.dataset.gitRepoCrumb).toBe('picker');
    expect(words(crumb())).toBe('atlas main');
    git.showInTab(ATLAS, 'web');
    await vi.waitFor(() => expect(words(crumb())).toBe('web main'));
  });

  it('inside Git is the same picker: the project’s repositories alone, another one a tab of its own', async () => {
    const repo = await project('ref,git-repos');
    // The tab reads the names for its graph, its worktrees among them: the menu lists none.
    await repo.needRefs();
    await inGit();
    // The tab shows the first repository, as GitTab makes it its own once it shows.
    const first = layout.active.id;
    layout.patch(first, { repo: repo.view.key, title: '' });
    onTestFinished(() => {
      git.pick(ATLAS, git.project(ATLAS).repos[0]?.id ?? '');
      layout.forceClose(layout.tabs.filter((t) => t.kind === 'git').map((t) => t.id));
    });
    show(RepoCrumb, { context: context() });
    await settle();
    await click('[data-git-repo-crumb="picker"]');
    expect(rows().map((r) => words(r))).toEqual(SEVERAL);
    expect(rows().every((r) => r.getAttribute('role') === 'menuitemradio')).toBe(true);
    expect(document.querySelector('[data-overlay="menu"] [role="presentation"]')).toBeNull();
    await click(rows().find((r) => r.textContent?.includes('billing-sdk')) as HTMLElement);
    await settle();
    expect(git.view(ATLAS, 'tab')?.name).toBe('billing-sdk');
    const sdk = git.project(ATLAS).repos.find((r) => r.name === 'billing-sdk');
    expect(layout.tabs.filter((t) => t.kind === 'git').map((t) => [t.id, t.repo, t.title])).toEqual([
      [first, repo.view.key, ''],
      [gitId(ATLAS, sdk?.key), sdk?.key, 'billing-sdk'],
    ]);
    expect(layout.active.repo).toBe(sdk?.key);
    // The first repository again: its tab comes back.
    await click('[data-git-repo-crumb="picker"]');
    await click(rows().find((r) => r.textContent?.includes(repo.view.name)) as HTMLElement);
    await settle();
    expect([layout.active.id, git.view(ATLAS, 'tab')?.id]).toEqual([first, repo.view.id]);
  });

  it('inside Git with one repository is the chip without a chevron, its worktrees not in it', async () => {
    const repo = await project();
    await repo.needRefs();
    await inGit();
    show(RepoCrumb, { context: context() });
    await settle();
    expect(crumb()?.dataset.gitRepoCrumb).toBe('plain');
    expect(words(crumb())).toBe('atlas main');
    expect(crumb()?.closest('button')).toBeNull();
  });

  it('inside Git lists a worktree the tab shows first, checked, the repositories to go back to', async () => {
    await project('ref,git-worktree');
    await inGit();
    git.showInTab(ATLAS, 'wt-git-hunks');
    onTestFinished(() => git.pick(ATLAS, git.project(ATLAS).repos[0]?.id ?? ''));
    show(RepoCrumb, { context: context() });
    await settle();
    const picker = $('[data-git-repo-crumb="picker"]');
    expect(words(picker)).toBe('git-hunks task/git-hunks');
    await click(picker);
    expect(rows().map((r) => words(r))).toEqual(['git-hunks task/git-hunks', 'atlas main']);
    expect(rows()[0]?.getAttribute('aria-checked')).toBe('true');
    await click(rows()[1] ?? '');
    await settle();
    expect(git.view(ATLAS, 'tab')?.name).toBe('atlas');
  });
});

describe('the actions in the head', () => {
  const items = () => all('[data-overlay="menu"] [role^="menuitem"]').map((i) => words(i));

  it('beside a chat open the repository’s Git, then ⋯ at the end', async () => {
    const repo = await project('ref,git-repos', 'web');
    show(ChangesActions, { context: context() });
    await settle();
    const open = $('[data-git-panel-open]');
    const more = $('[data-git-panel-more]');
    expect(open.getAttribute('aria-label')).toBe('Open web in Git');
    expect(open.querySelector('svg.lucide-square-arrow-out-up-right')).not.toBeNull();
    expect(open.nextElementSibling).toBe(more);
    expect([open.dataset.iconButton, more.dataset.iconButton]).toEqual(['ghost', 'ghost']);
    await click(open);
    await settle();
    expect([layout.active.kind, layout.active.projectId]).toEqual(['git', ATLAS]);
    expect(git.view(ATLAS, 'tab')?.id).toBe(repo.id);
  });

  it('open the worktree a chat runs in, in Git', async () => {
    await project('ref,git-worktree');
    show(ChangesActions, { context: context(inWorktree) });
    await settle();
    expect($('[data-git-panel-open]').getAttribute('aria-label')).toBe('Open git-hunks in Git');
    await click('[data-git-panel-open]');
    await settle();
    expect(layout.active.kind).toBe('git');
    expect(git.view(ATLAS, 'tab')?.name).toBe('git-hunks');
  });

  it('inside Git are ⋯ alone, the menu of the changes', async () => {
    await project();
    await inGit();
    show(ChangesActions, { context: context() });
    await settle();
    expect(document.querySelector('[data-git-panel-open]')).toBeNull();
    const more = $('[data-git-panel-more]');
    expect(more.getAttribute('aria-label')).toBe('More actions');
    await click(more);
    expect(items()).toEqual(['Stage all', 'Unstage all', 'Stash with a message', 'Discard all']);
  });

  it('keep ⋯ over no changes, off and saying why, so ↗ stays where it is', async () => {
    await project('ref,git-clean');
    show(ChangesActions, { context: context() });
    await settle();
    const more = $('[data-git-panel-more]');
    expect(more.getAttribute('aria-disabled')).toBe('true');
    expect(more.getAttribute('aria-description')).toBe('No changes');
    expect(more.getAttribute('data-tip')).toBe('No changes');
    await click(more);
    expect(document.querySelector('[data-overlay="menu"]')).toBeNull();
    expect(document.querySelector('[data-git-panel-open]')).not.toBeNull();
  });

  it('are not there without a project', async () => {
    await project();
    show(ChangesActions, { context: { projectId: null, chat: null, session: null } });
    await settle();
    expect(document.querySelector('[data-git-panel-open], [data-git-panel-more]')).toBeNull();
  });
});

describe('the window’s body', () => {
  it('has no branch, sync or repository row over the changes', async () => {
    await project('ref,git-repos');
    column();
    await vi.waitFor(() => expect(paths().length).toBeGreaterThan(0));
    expect(
      document.querySelector('[data-git-panel-top], [data-git-panel-tool], [data-git-branch]'),
    ).toBeNull();
    // One repository control: the crumb.
    expect(all('[data-git-repository]')).toHaveLength(1);
    expect($('[data-git-pane]').dataset.gitPane).toBe('panel');
  });

  it('shows a folder of nested repositories one of them, there being nothing at its root', async () => {
    await project('ref,git-nested');
    expect(git.outside(ATLAS, null)).toBe(false);
    column();
    await vi.waitFor(() => expect(paths().length).toBeGreaterThan(0));
    expect(named()).toBe('core');
    expect(crumb()?.dataset.gitRepoCrumb).toBe('picker');
  });

  it('inside Git shows the tab’s checkout, also a worktree only the tab shows', async () => {
    await project('ref,git-worktree');
    git.showInTab(ATLAS, 'wt-git-hunks');
    // Beside a chat, the chats' pick.
    column();
    await vi.waitFor(() => expect(paths().some((p) => p.endsWith('README.md'))).toBe(true));
    expect(paths().some((p) => p.endsWith('hunks.rs'))).toBe(false);
    await cleanup();
    await inGit();
    column();
    await vi.waitFor(() => expect(paths().some((p) => p.endsWith('hunks.rs'))).toBe(true));
    expect($('[data-git-pane]').dataset.gitPane).toBe('tab');
    expect(named()).toBe('git-hunks');
  });

  it('beside a chat opens a row’s file in its Diff; inside Git the diff takes the graph’s place', async () => {
    const repo = await project();
    app.projects = [projectItem(ATLAS, 'atlas')];
    onTestFinished(() => void (app.projects = []));
    column();
    await vi.waitFor(() => expect(paths().length).toBeGreaterThan(0));
    const first = () => $('[data-git-pane] [data-file-row] button');
    await click(first());
    await settle();
    expect([layout.active.kind, layout.active.mode]).toEqual(['file', 'diff']);
    await cleanup();
    await inGit();
    column();
    await vi.waitFor(() => expect(paths().length).toBeGreaterThan(0));
    const tabs = layout.tabs.length;
    await click(first());
    await settle();
    expect(layout.active.kind).toBe('git');
    expect(layout.tabs.length).toBe(tabs);
    expect(repo.centre?.source.kind).toBeDefined();
  });

  it('says what runs over the changes beside a chat; inside Git that is the graph’s card', async () => {
    await project('ref,git-detached');
    column();
    await vi.waitFor(() => expect(document.querySelector('[data-git-strip="detached"]')).not.toBeNull());
    await cleanup();
    await inGit();
    column();
    await vi.waitFor(() => expect(document.querySelector('[data-git-pane]')).not.toBeNull());
    expect(document.querySelector('[data-git-strip]')).toBeNull();
  });

  it('hosts the New branch popover beside a chat only: inside Git the tab does', async () => {
    const repo = await project('ref,git-detached');
    column();
    await vi.waitFor(() => expect(document.querySelector('[data-git-pane]')).not.toBeNull());
    const anchor = $('[data-git-strip="detached"] button');
    gitUi.newBranch = { repo, start: null, from: repo.head?.label ?? '', anchor, align: 'start' };
    await vi.waitFor(() =>
      expect(document.querySelector('[data-overlay][aria-label="New branch"]')).not.toBeNull(),
    );
    gitUi.newBranch = null;
    await cleanup();
    await inGit();
    column();
    await vi.waitFor(() => expect(document.querySelector('[data-git-pane]')).not.toBeNull());
    gitUi.newBranch = {
      repo,
      start: null,
      from: repo.head?.label ?? '',
      anchor: $('[data-git-pane]'),
      align: 'start',
    };
    await settle();
    expect(document.querySelector('[data-overlay][aria-label="New branch"]')).toBeNull();
  });

  it('keeps the head’s height free over what stands in place of the changes', async () => {
    await installDevMocks('ref,git-refused');
    await git.rescan(ATLAS);
    show(ChangesPanel, { context: context() });
    await settle();
    expect($('[data-git-panel-state]').className).toContain('pt-(--head-room)');
  });
});

describe('where a branch without an upstream goes', () => {
  const ask = () =>
    show(ChooseRemote, { open: true, remotes: ['origin', 'upstream'], onpick: () => {}, onclose: () => {} });
  /** A control on screen, as the toolbar or the window draws it. */
  function control(html: string): void {
    const place = document.createElement('div');
    place.innerHTML = html;
    document.body.append(place);
  }

  it('is asked at Git’s Push tool, else at the commit button whose Commit and push asked', async () => {
    control('<button data-git-commit id="commit">Commit and push</button>');
    control('<button data-git-tool="push" id="push">Push</button>');
    ask();
    await settle();
    expect(document.querySelector('[data-overlay="popover"]')).not.toBeNull();
    expect(document.querySelector('[data-overlay="dialog"]')).toBeNull();
    await cleanup();
    control('<button data-git-commit id="commit">Commit and push</button>');
    ask();
    await settle();
    expect(document.querySelector('[data-overlay="popover"]')).not.toBeNull();
  });

  it('is a dialog where neither is on screen', async () => {
    control('<div inert><button data-git-commit>Commit and push</button></div>');
    ask();
    await settle();
    expect(document.querySelector('[data-overlay="popover"]')).toBeNull();
    expect(document.querySelector('[data-overlay="dialog"]')).not.toBeNull();
  });
});
