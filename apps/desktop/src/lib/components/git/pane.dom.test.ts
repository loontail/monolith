// The uncommitted changes of a checkout: the groups, the row's
// button and the keys, what the centre shows, the message and the commit button with its menu; and a
// commit's files.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { all, $, cleanup, click, press, settle, show } from '$lib/components/ui/dom';
import { git, gitDialogs } from '$lib/git';
import { gitBindings, useGitApi, type GitOp, type OpResult, type RepoDetail } from '$lib/git/api';
import {
  change,
  fakeGitApi,
  fileDiff,
  ok,
  REPO_ID,
  repoBrief,
  repoDetail,
  repoList,
  repoView,
} from '$lib/git/fake';
import type { RepoState } from '$lib/git/repo.svelte';
import type { RootInfo } from '$lib/ipc/bindings';
import { app, layout } from '$lib/stores';
import { project as projectItem } from '$lib/testing';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import FilesOf from './CommitFiles.svelte';
import PaneOf from './WorkingPane.svelte';

const WorkingPane = PaneOf as unknown as Component<Record<string, unknown>>;
const CommitFiles = FilesOf as unknown as Component<Record<string, unknown>>;

const FILES = [
  change('src/a.rs', { added: 3, removed: 1 }),
  change('src/b.rs'),
  change('src/new.rs', { untracked: true, letter: 'A', added: 2, removed: 0 }),
  change('README.md', { group: 'staged', added: 2, removed: 2 }),
];
const detail = (over: Partial<RepoDetail> = {}): RepoDetail =>
  repoDetail({
    files: FILES,
    brief: repoBrief({
      changed: true,
      head: { kind: 'branch', branch: 'main', oid: 'a'.repeat(40), label: 'main' },
    }),
    headMessage: 'Clamp terminal resize',
    ...over,
  });

let ops: GitOp[] = [];
let project = 0;

/** Another repository of the project, in a subfolder. */
const WEB = repoView({
  id: 'web',
  key: 'c:\\src\\atlas\\web\\.git',
  name: 'web',
  rel: 'web',
  kind: 'nested',
});

async function pane(
  where: 'panel' | 'tab',
  over: Partial<RepoDetail> = {},
  several = false,
): Promise<RepoState> {
  ops = [];
  useGitApi(
    fakeGitApi({
      gitRepos: () => ok(repoList(several ? { repos: [repoView(), WEB] } : {})),
      gitRepo: () => ok(detail(over)),
      gitOp: (_repo, op) => {
        ops.push(op);
        return ok<OpResult>({ kind: 'done', detail: detail(over), refsMoved: false, note: null });
      },
    }),
  );
  const projectId = `pane-${++project}`;
  await git.ensure(projectId);
  const repo = git.repo(REPO_ID);
  if (!repo) throw new Error('no repository');
  repo.take(detail(over));
  repo.draft = '';
  repo.amend = false;
  repo.skipHooks = false;
  repo.pushes = false;
  repo.sent = null;
  show(WorkingPane, { projectId, repo, where });
  await settle();
  return repo;
}

const rows = (group: string) => all(`[data-git-files="${group}"] [data-file-row]`);
const row = (path: string) => $(`[data-file-row$=" ${path}"], [data-file-row$="?${path}"]`);
const rowButton = (path: string) => row(path).querySelector<HTMLButtonElement>('button') as HTMLButtonElement;
const focusedRow = () => document.activeElement?.closest<HTMLElement>('[data-file-row]')?.dataset.fileRow;

afterEach(async () => {
  await cleanup();
  useGitApi(gitBindings);
});

describe('the lists of a pane (2.1)', () => {
  it('lists Changes and Staged as git does, each row named in full', async () => {
    await pane('panel');
    expect(rows('Changes').map((r) => r.dataset.fileRow)).toEqual([
      'unstaged src/a.rs',
      'unstaged src/b.rs',
      'unstaged ?src/new.rs',
    ]);
    expect(rows('Staged').map((r) => r.dataset.fileRow)).toEqual(['staged README.md']);
    expect(row('src/a.rs').getAttribute('aria-label')).toBe('a.rs, src, modified, 3 added, 1 removed');
  });

  it('stages a file with its button, at once, and the focus takes the row that comes in its place', async () => {
    await pane('panel');
    const stage = row('src/a.rs').querySelector<HTMLButtonElement>('button[aria-label="Stage"]');
    stage?.focus();
    await click(stage as HTMLButtonElement);
    expect(ops).toEqual([{ op: 'stage', paths: ['src/a.rs'] }]);
    expect(focusedRow()).toBe('unstaged src/b.rs');
  });

  it('goes from row to row with the arrows, over the groups, and Space stages or unstages', async () => {
    await pane('panel');
    rowButton('src/b.rs').focus();
    await press('ArrowDown');
    await press('ArrowDown');
    expect(focusedRow()).toBe('staged README.md');
    await press(' ', { code: 'Space' });
    expect(ops).toEqual([{ op: 'unstage', paths: ['README.md'] }]);
    await press('Home');
    expect(focusedRow()).toBe('unstaged src/a.rs');
  });

  it('asks to discard the selected files of a group with Delete', async () => {
    await pane('panel');
    await click(rowButton('src/a.rs'), { ctrlKey: true });
    await click(rowButton('src/new.rs'), { ctrlKey: true });
    rowButton('src/new.rs').focus();
    await press('Delete');
    expect(ops).toEqual([
      {
        op: 'discard',
        files: [
          { path: 'src/a.rs', from: null, group: 'unstaged', untracked: false },
          { path: 'src/new.rs', from: null, group: 'unstaged', untracked: true },
        ],
      },
    ]);
  });

  it('gives the focus of a row that left later to the row in its place, and takes none from elsewhere', async () => {
    const repo = await pane('panel');
    rowButton('src/a.rs').focus();
    // A discard after its question: the core's answer has the file no more.
    repo.take(detail({ files: FILES.filter((e) => e.path !== 'src/a.rs') }));
    await settle();
    expect(focusedRow()).toBe('unstaged src/b.rs');
    // The user went elsewhere: a row that leaves then takes nothing.
    (document.activeElement as HTMLElement).blur();
    await new Promise((done) => setTimeout(done, 50));
    repo.take(detail({ files: FILES.filter((e) => !e.path.startsWith('src/')) }));
    await settle();
    expect(document.activeElement).toBe(document.body);
  });

  it('moves no focus while a long list only stops drawing its row, which takes it back when drawn', async () => {
    const many = Array.from({ length: 300 }, (_, i) => change(`part_${String(i).padStart(4, '0')}.rs`));
    await pane('tab', { files: many });
    const grid = $('[data-git-files="Changes"] [role="grid"]');
    // The card fills the pane and its rows scroll in it.
    const scroller = $('[data-git-files="Changes"] [data-git-scroll]');
    const scrolled = async (top: number) => {
      // The rows' box stands `top` px above the pane's: the list draws the rows seen there.
      grid.getBoundingClientRect = () => new DOMRect(0, -top, 300, many.length * 38);
      scroller.dispatchEvent(new Event('scroll'));
      await settle();
    };
    rowButton('part_0001.rs').focus();
    await scrolled(76);
    // Drawn still, two rows lower among the drawn ones.
    expect(focusedRow()).toBe('unstaged part_0001.rs');
    await scrolled(800);
    expect(all('[data-file-row$=" part_0001.rs"]')).toHaveLength(0);
    expect(focusedRow()).toBeUndefined();
    await scrolled(1600);
    expect(focusedRow()).toBeUndefined();
    await scrolled(0);
    expect(focusedRow()).toBe('unstaged part_0001.rs');
  });

  it('keeps a row selected while the centre shows its file, also once the file is tracked', async () => {
    const repo = await pane('tab');
    repo.open({ kind: 'untracked', path: 'src/new.rs' });
    await settle();
    expect(row('src/new.rs').getAttribute('aria-selected')).toBe('true');
    // `git add -N` elsewhere: the view shows the work tree against the index now.
    repo.take(detail({ files: [change('src/new.rs', { letter: 'A', added: 2, removed: 0 })] }));
    await settle();
    expect(row('src/new.rs').getAttribute('aria-selected')).toBe('true');
  });

  it('keeps the panel’s row selected while its file’s Diff is the tab, also once the file is tracked', async () => {
    app.projects = [projectItem(`pane-${project + 1}`)];
    const repo = await pane('panel');
    await click(rowButton('src/new.rs'));
    expect(layout.active).toMatchObject({ kind: 'file', mode: 'diff' });
    expect(row('src/new.rs').getAttribute('aria-selected')).toBe('true');
    // Staged with +, then changed again: its Diff shows the work tree against the index.
    repo.take(
      detail({
        files: [
          change('src/new.rs', { group: 'staged', letter: 'A', added: 2, removed: 0 }),
          change('src/new.rs', { added: 1, removed: 0 }),
        ],
      }),
    );
    await settle();
    const [changed] = rows('Changes');
    const [staged] = rows('Staged');
    expect(changed?.getAttribute('aria-selected')).toBe('true');
    expect(staged?.getAttribute('aria-selected')).toBe('false');
    app.projects = [];
  });

  it('closes the diff that shows when its row is clicked again, in the centre and in the tab', async () => {
    const repo = await pane('tab');
    await click(rowButton('src/a.rs'));
    expect(repo.centre?.source).toMatchObject({ kind: 'unstaged', path: 'src/a.rs' });
    await click(rowButton('src/a.rs'));
    expect(repo.centre).toBeNull();
    expect(row('src/a.rs').getAttribute('aria-selected')).toBe('false');
    await cleanup();

    app.projects = [projectItem(`pane-${project + 1}`)];
    await pane('panel');
    await click(rowButton('src/a.rs'));
    expect(layout.active).toMatchObject({ kind: 'file', mode: 'diff' });
    const shown = layout.active.id;
    await click(rowButton('src/a.rs'));
    await settle();
    expect(layout.tabs.map((t) => t.id)).not.toContain(shown);
    app.projects = [];
  });

  it('gives a tab it did not open back what it showed when its row is clicked again, and closes no tab', async () => {
    app.projects = [projectItem(`pane-${project + 1}`)];
    await pane('panel');
    await click(row('src/a.rs').querySelector<HTMLElement>('[data-row-extra]') as HTMLElement);
    expect(layout.active).toMatchObject({ kind: 'file', mode: 'edit' });
    const kept = layout.active.id;
    await click(rowButton('src/a.rs'));
    expect(layout.active).toMatchObject({ id: kept, mode: 'diff' });
    await click(rowButton('src/a.rs'));
    expect(layout.tabs.map((t) => t.id)).toContain(kept);
    expect(layout.active).toMatchObject({ id: kept, mode: 'edit' });
    expect(row('src/a.rs').getAttribute('aria-selected')).toBe('false');
    layout.forceClose(layout.tabs.map((t) => t.id));
    app.projects = [];
  });

  it('takes the second click of a double click for no click again', async () => {
    const repo = await pane('tab');
    await click(rowButton('src/a.rs'));
    await click(rowButton('src/a.rs'), { detail: 2 });
    expect(repo.centre?.source).toMatchObject({ kind: 'unstaged', path: 'src/a.rs' });
    await cleanup();

    app.projects = [projectItem(`pane-${project + 1}`)];
    await pane('panel');
    await click(rowButton('src/a.rs'));
    const shown = layout.active.id;
    await click(rowButton('src/a.rs'), { detail: 2 });
    expect(layout.active).toMatchObject({ id: shown, mode: 'diff' });
    layout.forceClose(layout.tabs.map((t) => t.id));
    app.projects = [];
  });

  it('opens a file in Edit from its row, not one that is deleted', async () => {
    app.projects = [projectItem(`pane-${project + 1}`)];
    await pane('tab', { files: [...FILES, change('src/gone.rs', { letter: 'D', added: 0, removed: 4 })] });
    const edit = (path: string) => row(path).querySelector<HTMLElement>('[data-row-extra]');
    expect(edit('src/gone.rs')).toBeNull();
    await click(edit('src/a.rs') as HTMLElement);
    expect(layout.active).toMatchObject({ kind: 'file', mode: 'edit' });
    expect(layout.active.target?.path).toBe('src/a.rs');
    layout.forceClose(layout.tabs.map((t) => t.id));
    app.projects = [];
  });

  it('says No changes without files, and the commit stays off', async () => {
    await pane('panel', { files: [] });
    expect($('[data-git-pane="panel"]').textContent).toContain('No changes');
    expect([commitText(), commitOff(), commitWhy()]).toEqual(['Commit', true, 'Nothing to commit']);
  });
});

const commitText = () => $('[data-git-commit]').textContent?.trim();
/** The commit button cannot run: it keeps the focus and says why in its tooltip and description. */
const commitOff = () => $('[data-git-commit]').getAttribute('aria-disabled') === 'true';
const commitWhy = () => $('[data-git-commit]').getAttribute('aria-description');
const more = () => $('[data-split-more]') as HTMLButtonElement;
/** A row of the commit button's menu, by its words. */
const menuRow = (words: string) => {
  const row = all('[data-overlay="menu"] [role^="menuitem"]').find((r) => r.textContent?.includes(words));
  if (!row) throw new Error(`no row ${words}`);
  return row;
};
const ORIGIN = {
  remotes: [
    { name: 'origin', address: 'x', pushAddress: null, host: null, kind: null, hostId: null, web: null },
  ],
  push: { remote: 'origin', branch: 'main', name: 'origin/main', ahead: 1, rewritten: false, new: false },
} as Partial<RepoDetail>;

describe('what is in progress and its conflicts', () => {
  const both = {
    group: 'conflict' as const,
    letter: '!',
    conflict: 'bothChanged' as const,
    added: null,
    removed: null,
  };
  const merging: Partial<RepoDetail> = {
    files: [change('src/a.rs', both), change('src/b.rs', both), change('README.md', { group: 'staged' })],
    op: { kind: 'merge', from: 'feature/x', squash: false },
    marked: ['src/a.rs'],
    sides: { current: 'main', incoming: 'feature/x' },
    pendingMessage: "Merge branch 'feature/x'",
  };
  const banner = () => $('[data-git-banner]');
  const ways = (path: string) =>
    [...row(path).querySelectorAll<HTMLButtonElement>('button[data-row-extra]')].map((b) =>
      b.getAttribute('aria-label'),
    );

  it('says what is in progress over the panel, with its files in conflict and Abort', async () => {
    await pane('tab', merging);
    expect(banner().dataset.gitBanner).toBe('merge');
    expect(banner().textContent).toContain('Merging feature/x into main');
    expect(banner().textContent).toContain('2 files in conflict');
    const buttons = [...banner().querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(buttons).toEqual(['Abort']);
    await click([...banner().querySelectorAll<HTMLElement>('button')].at(-1) as HTMLElement);
    expect(ops).toEqual([{ op: 'abort' }]);
    expect($('[data-git-conflict-mark]').textContent?.trim()).toBe('2');
  });

  it('a rebase says its step and has Skip; a pick names its commit', async () => {
    const id = 'c'.repeat(40);
    await pane('panel', {
      ...merging,
      op: {
        kind: 'rebase',
        branch: 'feature/x',
        onto: 'main',
        step: 3,
        total: 7,
        subject: 'Add x',
        conflicts: true,
        id,
      },
    });
    expect(banner().textContent).toContain('Rebasing feature/x onto main · 3 of 7');
    expect(banner().textContent).toContain('“Add x”');
    expect([...banner().querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual([
      'Skip',
      'Abort',
    ]);
    await cleanup();
    await pane('panel', { ...merging, op: { kind: 'cherryPick', subject: 'Add y', remaining: 1, id } });
    expect(banner().textContent).toContain('Cherry-picking ccccccc');
    expect([...banner().querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Abort']);
  });

  it('offers a conflict’s ways out on its row, Mark resolved once no markers are left', async () => {
    await pane('tab', merging);
    expect(ways('src/a.rs')).toEqual([
      'Open in merge tool',
      'Take current, main',
      'Take incoming, feature/x',
    ]);
    expect(ways('src/b.rs')).toEqual([
      'Open in merge tool',
      'Take current, main',
      'Take incoming, feature/x',
      'Mark resolved',
    ]);
    const take = row('src/b.rs').querySelector<HTMLButtonElement>(
      'button[aria-label="Take incoming, feature/x"]',
    );
    await click(take as HTMLButtonElement);
    expect(ops).toEqual([{ op: 'resolveAll', how: 'incoming', paths: ['src/b.rs'] }]);
  });

  it('finishes it with the commit button once no conflict is left: its commit, or Continue', async () => {
    await pane('tab', merging);
    // It says what it will do; what it waits for is its tooltip.
    expect([commitText(), commitOff(), commitWhy()]).toEqual([
      'Commit and merge',
      true,
      'Resolve the conflicts first',
    ]);
    await click('[data-git-commit]');
    expect(ops).toEqual([]);
    await cleanup();
    const resolved = { ...merging, files: [change('src/a.rs', { group: 'staged' })], marked: [] };
    const repo = await pane('tab', resolved);
    repo.draft = "Merge branch 'feature/x'";
    await settle();
    expect(commitText()).toBe('Commit and merge');
    await click('[data-git-commit]');
    expect(ops[0]).toMatchObject({ op: 'commit', message: "Merge branch 'feature/x'" });
    await cleanup();
    await pane('tab', {
      ...resolved,
      op: { kind: 'revert', subject: 'Add y', remaining: 1, id: 'd'.repeat(40) },
      pendingMessage: 'Revert "Add y"',
    });
    expect(commitText()).toBe('Continue revert');
    await click('[data-git-commit]');
    expect(ops).toEqual([{ op: 'proceed' }]);
  });

  it('says so where the button pushes the merge’s commit after it; Continue pushes nothing', async () => {
    const resolved = { ...merging, ...ORIGIN, files: [change('src/a.rs', { group: 'staged' })], marked: [] };
    let repo = await pane('tab', resolved);
    repo.pushes = true;
    repo.draft = "Merge branch 'feature/x'";
    await settle();
    expect(commitText()).toBe('Commit, merge and push');
    await click('[data-git-commit]');
    expect(ops.map((o) => o.op)).toEqual(['commit', 'push']);
    await cleanup();
    repo = await pane('tab', {
      ...resolved,
      op: { kind: 'revert', subject: 'Add y', remaining: 1, id: 'd'.repeat(40) },
      pendingMessage: 'Revert "Add y"',
    });
    repo.pushes = true;
    await settle();
    expect(commitText()).toBe('Continue revert');
  });
});

describe('the commit (2.1)', () => {
  it('commits the staged files with Ctrl+Enter in the message, and the box empties', async () => {
    const repo = await pane('panel');
    const box = $('textarea[data-git-message]') as HTMLTextAreaElement;
    box.focus();
    repo.draft = 'Update the README';
    await settle();
    expect(($('[data-git-commit]') as HTMLButtonElement).disabled).toBe(false);
    await press('Enter', { ctrlKey: true });
    expect(ops).toEqual([{ op: 'commit', message: 'Update the README', amend: false, skipHooks: false }]);
    expect(repo.draft).toBe('');
  });

  it('takes HEAD’s message into an empty box for Amend, and gives the draft back without it', async () => {
    const repo = await pane('panel');
    await click(more());
    expect(menuRow('Amend last commit').textContent).toContain('Replaces aaaaaaa');
    await click(menuRow('Amend last commit'));
    expect(repo.amend).toBe(true);
    expect(($('textarea[data-git-message]') as HTMLTextAreaElement).value).toBe('Clamp terminal resize');
    expect(commitText()).toBe('Amend');
    expect(more().getAttribute('aria-label')).toBe('Commit options, on: Amend last commit');
    await click(menuRow('Amend last commit'));
    expect(repo.draft).toBe('');
    expect([commitText(), commitWhy()]).toEqual(['Commit', 'Write a message to commit']);
    expect(ops).toEqual([]);
  });

  it('says what it does, what is missing in its tooltip, and its chevron stays on', async () => {
    await pane('panel');
    expect([commitText(), commitOff(), commitWhy()]).toEqual(['Commit', true, 'Write a message to commit']);
    expect($('[data-git-commit]').getAttribute('data-tip')).toBe('Write a message to commit');
    // The reason alone: no keys while it cannot run.
    expect($('[data-git-commit]').hasAttribute('data-tip-keys')).toBe(false);
    // Its icon is the one it has when it can run.
    expect($('[data-git-commit] svg').outerHTML).toContain('git-commit-horizontal');
    expect(more().disabled).toBe(false);
    await cleanup();
    (await pane('panel', { files: FILES.filter((f) => f.group !== 'staged') })).draft = 'Update the README';
    await settle();
    expect([commitText(), commitWhy()]).toEqual(['Commit', 'Stage changes to commit']);
  });

  it('commits into the branch, and names the repository too where the project has several', async () => {
    await pane('panel');
    await click(more());
    expect(menuRow('Commit').textContent).toContain('Staged changes into main');
    expect($('[data-git-commit]').getAttribute('data-tip')).toBe('Write a message to commit');
    await cleanup();
    const repo = await pane('panel', {}, true);
    await click(more());
    expect(menuRow('Commit').textContent).toContain('Staged changes into atlas · main');
    await press('Escape');
    repo.draft = 'Update the README';
    await settle();
    expect($('[data-git-commit]').getAttribute('data-tip')).toBe('Staged changes into atlas · main');
  });

  it('leaves the message with Esc for the graph of the Git tab on screen, beside it', async () => {
    // Two Git tabs: one hidden, one on screen; the window stands outside both.
    const hidden = document.createElement('div');
    hidden.setAttribute('inert', '');
    hidden.innerHTML = '<div data-git-tab><div data-git-rows tabindex="0" id="hidden-rows"></div></div>';
    const shown = document.createElement('div');
    shown.innerHTML = '<div data-git-tab><div data-git-rows tabindex="0" id="shown-rows"></div></div>';
    await pane('panel', { files: [] });
    document.body.append(hidden, shown);
    ($('textarea[data-git-message]') as HTMLTextAreaElement).focus();
    await press('Escape');
    expect(document.activeElement?.id).toBe('shown-rows');
  });

  it('shows the ring of the row Esc leaves the message for, after a click into the message too', async () => {
    await pane('panel');
    const root = document.documentElement;
    root.removeAttribute('data-keys');
    ($('textarea[data-git-message]') as HTMLTextAreaElement).focus();
    await press('Escape');
    expect(document.activeElement?.closest('[data-file-row]')).not.toBeNull();
    expect(root.hasAttribute('data-keys')).toBe(true);
    root.removeAttribute('data-keys');
  });

  it('only chooses in its menu what the button does: nothing runs, and the button says it', async () => {
    const repo = await pane('panel', ORIGIN);
    await click(more());
    expect(menuRow('Commit and push').textContent).toContain('Then push to origin/main');
    await click(menuRow('Commit and push'));
    expect(ops).toEqual([]);
    expect(repo.pushes).toBe(true);
    expect([commitText(), commitWhy()]).toEqual(['Commit and push', 'Write a message to commit']);
    repo.draft = 'Update the README';
    await settle();
    expect(commitText()).toBe('Commit and push');
  });

  it('commits, then pushes, when the button pushes; and says so for a moment', async () => {
    const repo = await pane('panel', ORIGIN);
    repo.pushes = true;
    repo.draft = 'Update the README';
    await settle();
    await click('[data-git-commit]');
    expect(ops).toEqual([
      { op: 'commit', message: 'Update the README', amend: false, skipHooks: false },
      { op: 'push' },
    ]);
    expect(commitText()).toBe('Pushed 1 commit to origin/main');
  });

  it('replaces a pushed commit with the force push that asks, and publishes without a remote', async () => {
    const rewritten = { ...ORIGIN, push: { ...ORIGIN.push, rewritten: true } } as Partial<RepoDetail>;
    let repo = await pane('panel', rewritten);
    repo.pushes = true;
    repo.draft = 'Update the README';
    await settle();
    $('textarea[data-git-message]').focus();
    await press('Enter', { ctrlKey: true });
    expect(ops.map((o) => o.op)).toEqual(['commit', 'forcePush']);
    await cleanup();
    repo = await pane('panel');
    repo.pushes = true;
    repo.draft = 'Update the README';
    await settle();
    expect(commitText()).toBe('Commit and publish');
    await click('[data-git-commit]');
    // Publish is Add a remote on New repository: it opens after the commit.
    expect(ops.map((o) => o.op)).toEqual(['commit']);
    expect(gitDialogs.shown).toMatchObject({ kind: 'addRemote', publish: true });
    gitDialogs.close();
  });

  it('skips the hooks of one commit, and says so on the button', async () => {
    const repo = await pane('panel');
    repo.draft = 'Update the README';
    await settle();
    await click(more());
    expect(menuRow('Skip hooks').getAttribute('data-tip')).toContain('pre-push');
    await click(menuRow('Skip hooks'));
    expect(ops).toEqual([]);
    expect(commitText()).toBe('Commit · no hooks');
    await click('[data-git-commit]');
    expect(ops).toEqual([{ op: 'commit', message: 'Update the README', amend: false, skipHooks: true }]);
    expect(repo.skipHooks).toBe(false);
    expect(commitText()).toBe('Committed');
  });

  it('has no Commit and push on a detached HEAD, and says why', async () => {
    const head = { kind: 'detached', branch: null, oid: 'a'.repeat(40), label: 'aaaaaaa' };
    const repo = await pane('panel', {
      ...ORIGIN,
      brief: repoBrief({ changed: true, head: head as RepoDetail['brief']['head'] }),
    });
    repo.draft = 'Update the README';
    await settle();
    await click(more());
    expect(menuRow('Commit and push').getAttribute('aria-description')).toBe('Not on a branch');
    repo.pushes = true;
    await settle();
    expect([commitText(), commitWhy()]).toEqual(['Commit and push', 'Not on a branch']);
    await repo.send();
    expect(ops).toEqual([]);
  });

  it('is for a new message at once: typing ends what it said it did', async () => {
    const repo = await pane('panel');
    repo.draft = 'Update the README';
    await settle();
    await click('[data-git-commit]');
    expect(commitText()).toBe('Committed');
    repo.draft = 'Next';
    await settle();
    expect(commitText()).toBe('Commit');
    expect(($('[data-git-commit]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('says that HEAD is pushed under an Amend of it', async () => {
    const repo = await pane('panel', { pushedHead: true });
    repo.amend = true;
    await settle();
    expect($('[data-git-pane="panel"]').textContent).toContain('This commit is already pushed');
  });
});

describe('the files of a commit', () => {
  it('shows a file’s diff on a click, the graph on a click on it again, and takes a double click for one', async () => {
    const repo = await pane('tab');
    await cleanup();
    const files = FILES.slice(0, 2);
    show(CommitFiles, {
      projectId: `pane-${project}`,
      repo,
      files,
      truncated: false,
      source: (e: (typeof files)[number]) => ({ kind: 'commit', id: 'c1', path: e.path, from: null }),
      commit: 'c1',
    });
    await settle();
    await click(rowButton('src/a.rs'));
    expect(repo.centre?.source).toMatchObject({ kind: 'commit', path: 'src/a.rs' });
    await click(rowButton('src/a.rs'), { detail: 2 });
    expect(repo.centre?.source).toMatchObject({ kind: 'commit', path: 'src/a.rs' });
    await click(rowButton('src/a.rs'));
    expect(repo.centre).toBeNull();
  });

  it('offers Edit on a file the work tree has, not on one gone from it since the commit', async () => {
    const repo = await pane('tab');
    await cleanup();
    const projectId = `pane-${project}`;
    const item = projectItem(projectId);
    app.projects = [item];
    const root = { id: 'r1', kind: 'project', name: projectId, path: item.path, readOnly: false };
    const asked: string[][] = [];
    useWorkspace({
      ...workspaceBindings,
      wsRoots: async () => ({ status: 'ok', data: [root as RootInfo] }),
      fsStat: async (_root, paths) => {
        asked.push(paths);
        return {
          status: 'ok',
          data: paths.map((p) =>
            p === 'src/b.rs'
              ? { stat: null, error: 'notFound' as const }
              : { stat: { isDir: false, size: 1, version: null }, error: null },
          ),
        };
      },
    } as WorkspaceApi);
    try {
      const files = [...FILES.slice(0, 2), change('src/old.rs', { letter: 'D', added: 0, removed: 4 })];
      show(CommitFiles, {
        projectId,
        repo,
        files,
        truncated: false,
        source: (e: (typeof files)[number]) => ({ kind: 'commit', id: 'c1', path: e.path, from: null }),
        commit: 'c1',
      });
      await settle();
      expect(asked, 'one question for the files the commit kept').toEqual([['src/a.rs', 'src/b.rs']]);
      const edit = (path: string) => row(path).querySelector<HTMLElement>('[data-row-extra]');
      expect(edit('src/b.rs')).toBeNull();
      expect(edit('src/old.rs')).toBeNull();
      rowButton('src/b.rs').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
      await settle();
      expect(
        layout.tabs.some((t) => t.kind === 'file'),
        'a double click opens no tab of it',
      ).toBe(false);
      await click(edit('src/a.rs') as HTMLElement);
      expect(layout.active).toMatchObject({ kind: 'file', mode: 'edit' });
      expect(layout.active.target?.path).toBe('src/a.rs');
      // A double click on a file the work tree has: its tab, in the Diff of this commit from its
      // first change, where Edit opens too.
      const added = (n: number, text: string) => ({
        kind: 'add' as const,
        old: null,
        new: n,
        text,
        noNewline: false,
      });
      useGitApi(
        fakeGitApi({
          gitDiff: (_repo, source) =>
            ok(
              fileDiff({
                path: source.path,
                what: 'text',
                hunks: [{ oldStart: 3, newStart: 3, section: '', lines: [added(4, 'b')] }],
              }),
            ),
        }),
      );
      layout.forceClose(layout.tabs.map((t) => t.id));
      rowButton('src/a.rs').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
      await vi.waitFor(() => expect(layout.active.reveal?.line).toBe(4));
      expect(layout.active).toMatchObject({ kind: 'file', mode: 'diff' });
      expect(git.diffSource(layout.active.id)).toMatchObject({
        kind: 'past',
        past: { kind: 'commit', id: 'c1', path: 'src/a.rs' },
      });
    } finally {
      layout.forceClose(layout.tabs.map((t) => t.id));
      useWorkspace(workspaceBindings);
      app.projects = [];
    }
  });
});
