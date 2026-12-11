// The Changes window in a DOM, one in every place of the right column: its head is its name, whole,
// and the branch alone after it, which opens the branch menu under it; beside a chat the repository
// stands at the head's end (a picker of the project's repositories where there is a choice), before
// ↗ and ⋯; inside Git the graph's head has it. Under the head the changes and the commit, without a
// branch or sync row. Inside Git it shows the tab's checkout, a row's diff takes the graph's place,
// and what runs and the New branch popover are the tab's.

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
import { $, all, cleanup, click, press, settle, show } from '../../ui/dom';
import { PANELS, type PanelContext } from '../../shell/registry';
import RemoteOf from '../dialogs/ChooseRemote.svelte';
import BranchOf from './BranchButton.svelte';
import ActionsOf from './ChangesActions.svelte';
import PanelOf from './ChangesPanel.svelte';
import RepoOf from './ChangesRepo.svelte';

type View = Component<Record<string, unknown>>;
const ChangesActions = ActionsOf as unknown as View;
const ChangesPanel = PanelOf as unknown as View;
const BranchButton = BranchOf as unknown as View;
const ChangesRepo = RepoOf as unknown as View;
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

/** The window as the column draws it: its branch, its repository, its actions and its body. */
function column(checkout: PanelChat | null = null): void {
  show(BranchButton, { context: context(checkout) });
  show(ChangesRepo, { context: context(checkout) });
  show(ChangesActions, { context: context(checkout) });
  show(ChangesPanel, { context: context(checkout) });
}

const repository = () => document.querySelector<HTMLElement>('[data-git-repository]');
const branch = () => document.querySelector<HTMLElement>('[data-git-branch]');
/** The repository's name at the head's end. */
const named = () => words(repository()?.querySelector('[data-git-repo-name]'));
/** The rows of the window's lists, by their paths. */
const paths = () => all('[data-git-pane] [data-file-row]').map((row) => row.dataset.fileRow ?? '');

afterEach(async () => {
  gitUi.newBranch = null;
  await cleanup();
});

describe('the Changes window’s entry', () => {
  it('has the branch after the window’s name, the repository at its end, over a view it scrolls under', () => {
    const entry = PANELS.find((p) => p.id === 'changes');
    expect(entry?.page).toBe(BranchOf);
    expect(entry?.end).toBe(RepoOf);
    expect(entry?.actions).toBe(ActionsOf);
    expect(entry?.over).toBe(true);
  });
});

describe('the branch in the head', () => {
  it('is the branch alone, its whole name, a chevron: no repository in it', async () => {
    await project('ref,git-repos');
    show(BranchButton, { context: context() });
    await settle();
    const button = $('[data-git-branch="button"]');
    expect(button.tagName).toBe('BUTTON');
    expect(words(button)).toBe('main');
    expect(button.getAttribute('aria-label')).toBe('Branch: main');
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.querySelector('svg.lucide-chevron-down')).not.toBeNull();
    expect(document.querySelector('[data-git-repository], [data-crumb-sep]')).toBeNull();
  });

  it('names what a detached HEAD is at, by a commit’s sign', async () => {
    const repo = await project('ref,git-detached');
    show(BranchButton, { context: context() });
    await settle();
    const button = $('[data-git-branch="button"]');
    expect(words(button)).toBe(repo.head?.label);
    expect(button.getAttribute('aria-label')).toBe(`HEAD at ${repo.head?.label}`);
    expect(button.querySelector('svg.lucide-git-commit-horizontal')).not.toBeNull();
  });

  it('beside a chat opens the branch menu under it, its own: Recent, the field, a pick checks it out', async () => {
    const repo = await project();
    await repo.needRefs();
    show(BranchButton, { context: context() });
    await settle();
    await click('[data-git-branch="button"]');
    await vi.waitFor(() => expect(document.querySelector('[data-git-branches]')).not.toBeNull());
    expect($('[data-git-branch="button"]').getAttribute('aria-expanded')).toBe('true');
    expect(gitUi.branches).toBeNull();
    const values = () => all('[data-git-branches] [data-pick-row]').map((r) => r.dataset.value);
    await vi.waitFor(() => expect(values()[0]).toBe('local main'));
    expect(document.querySelector('[data-git-branches] input')).not.toBeNull();
    expect(document.querySelector('[data-git-branches] [data-git-branch-more]')).not.toBeNull();
    // Its own click closes it.
    await click('[data-git-branch="button"]');
    await vi.waitFor(() => expect(document.querySelector('[data-git-branches]')).toBeNull());
    // ↓ opens it as well.
    $('[data-git-branch="button"]').focus();
    await press('ArrowDown');
    await vi.waitFor(() => expect(document.querySelector('[data-git-branches]')).not.toBeNull());
    await vi.waitFor(() => expect(values()).toContain('local task/usage-ring'));
    await click(
      all('[data-git-branches] [data-pick-row]').find(
        (r) => r.dataset.value === 'local task/usage-ring',
      ) as HTMLElement,
    );
    await vi.waitFor(() => expect(repo.head?.label).toBe('task/usage-ring'));
    await vi.waitFor(() => expect(words(branch())).toBe('task/usage-ring'));
    expect(document.querySelector('[data-git-branches]')).toBeNull();
  });

  it('inside Git is the tab’s branch menu, Alt+B’s too', async () => {
    const repo = await project();
    await inGit();
    onTestFinished(() => {
      gitUi.branches = null;
    });
    show(BranchButton, { context: context() });
    await settle();
    await click('[data-git-branch="button"]');
    expect(gitUi.branches).toBe(repo.id);
    expect($('[data-git-branch="button"]').getAttribute('aria-expanded')).toBe('true');
    // The tab draws it; the window draws none of its own.
    expect(document.querySelector('[data-git-branches]')).toBeNull();
    await click('[data-git-branch="button"]');
    expect(gitUi.branches).toBeNull();
  });
});

describe('the repository at the head’s end', () => {
  /** The menu's rows, each its name, a second line only for what is wrong. */
  const rows = () => all('[data-overlay="menu"] [role^="menuitem"]');
  const SEVERAL = ['atlas', 'web', 'docs-site', 'billing-sdk', 'proto', 'infra Sign in to GitLab'];

  it('beside a chat is its words where there is one: nothing to press', async () => {
    await project();
    show(ChangesRepo, { context: context() });
    await settle();
    expect(repository()?.dataset.gitRepository).toBe('plain');
    expect(words(repository())).toBe('atlas');
    expect(repository()?.getAttribute('data-tip')).toBe('Repository: atlas');
    expect(repository()?.querySelector('svg.lucide-book-bookmark')).not.toBeNull();
    expect(repository()?.querySelector('svg.lucide-chevron-down')).toBeNull();
    expect(repository()?.closest('button')).toBeNull();
    expect(repository()?.querySelector('button')).toBeNull();
  });

  it('is the one nested repository of a folder that is none', async () => {
    await project('ref,git-nested=one');
    show(ChangesRepo, { context: context() });
    await settle();
    expect(repository()?.dataset.gitRepository).toBe('plain');
    expect(named()).toBe('core');
  });

  it('is a picker beside a chat where there are several, by names alone, whose pick moves the Git tab too', async () => {
    await project('ref,git-repos');
    show(ChangesRepo, { context: context() });
    await settle();
    const picker = $('[data-git-repository="picker"]');
    expect(picker.tagName).toBe('BUTTON');
    expect(words(picker)).toBe('atlas');
    expect(picker.getAttribute('aria-label')).toBe('Repository: atlas');
    expect(picker.querySelector('svg.lucide-chevron-down')).not.toBeNull();
    // Its own sign, apart from the branch's; a worktree's folder is not this.
    expect(picker.querySelector('svg.lucide-book-bookmark')).not.toBeNull();
    expect(picker.querySelector('svg.lucide-folder-git-2')).toBeNull();
    // Its name gives way where the column is narrow.
    expect(picker.querySelector('[data-git-repo-name]')?.className).toContain('@max-[360px]/head:hidden');
    await click(picker);
    expect(rows().map((r) => words(r))).toEqual(SEVERAL);
    expect(rows()[0]?.getAttribute('aria-checked')).toBe('true');
    await click(rows().find((r) => r.textContent?.includes('web')) as HTMLElement);
    await settle();
    expect(git.view(ATLAS, 'panel', null)?.name).toBe('web');
    expect(git.view(ATLAS, 'tab')?.name).toBe('web');
  });

  it('is a picker for a chat in a worktree, the worktree’s folder before its name', async () => {
    await project('ref,git-worktree');
    show(ChangesRepo, { context: context(inWorktree) });
    await settle();
    const picker = $('[data-git-repository="picker"]');
    expect(words(picker)).toBe('git-hunks');
    expect(picker.getAttribute('aria-label')).toBe('Worktree: git-hunks');
    expect(picker.querySelector('svg.lucide-folder-git-2')).not.toBeNull();
    await click(picker);
    expect(rows().map((r) => words(r))[0]).toBe('git-hunks');
  });

  it('is not there inside Git: the graph’s head has it', async () => {
    await project('ref,git-repos');
    await inGit();
    show(ChangesRepo, { context: context() });
    await settle();
    expect(repository()).toBeNull();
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
      document.querySelector(
        '[data-git-pane] :is([data-git-panel-top], [data-git-panel-tool], [data-git-branch])',
      ),
    ).toBeNull();
    // One repository control, at the head's end; the branch the head's own, apart.
    expect(all('[data-git-repository]')).toHaveLength(1);
    expect($('[data-git-pane]').dataset.gitPane).toBe('panel');
  });

  it('shows a folder of nested repositories one of them, there being nothing at its root', async () => {
    await project('ref,git-nested');
    expect(git.outside(ATLAS, null)).toBe(false);
    column();
    await vi.waitFor(() => expect(paths().length).toBeGreaterThan(0));
    expect(named()).toBe('core');
    expect(repository()?.dataset.gitRepository).toBe('picker');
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
    // Its head says the worktree's branch; the graph's head names the worktree.
    expect(words(branch())).toBe('task/git-hunks');
    expect(repository()).toBeNull();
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
