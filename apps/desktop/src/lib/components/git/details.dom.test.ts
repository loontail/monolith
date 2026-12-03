// The commit pane in a DOM: three lines under a commit's message (who with whom and when; for a
// merge what it took in and where; its hash and parents), the co-authors' trailers not twice, the
// author's picture from the host, its files as a list with their folders or as their tree, the choice
// kept for every commit,
// the tree's keys; several commits with what they are on, by whom, their files together and what
// their menu offers; a stash's actions under its title.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git, gitDialogs, setFilesTree } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { gitUi } from '$lib/git/ui.svelte';
import { $, all, cleanup, press, settle, show } from '../ui/dom';
import DetailsOf from './CommitDetails.svelte';
import SummaryOf from './CommitsSummary.svelte';
import StashOf from './StashDetails.svelte';

const CommitDetails = DetailsOf as unknown as Component<Record<string, unknown>>;
const CommitsSummary = SummaryOf as unknown as Component<Record<string, unknown>>;
const StashDetails = StashOf as unknown as Component<Record<string, unknown>>;

let repo: RepoState;
const commit = (subject: string) => repo.graph.commits.find((c) => c.subject === subject)?.id ?? '';
const words = (selector: string) => $(selector).textContent?.replace(/\s+/gu, ' ').trim();

beforeEach(async () => {
  await installDevMocks('ref');
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const found = view ? git.repo(view.id) : undefined;
  if (!found) throw new Error('no atlas');
  repo = found;
  // The graph is read while a tab shows the checkout.
  stop = repo.look('tab');
  await repo.refresh();
  await repo.needRefs();
  await vi.waitFor(() => expect(repo.graph.commits.length).toBeGreaterThan(10));
  setFilesTree(false);
});
afterEach(async () => {
  stop();
  await cleanup();
});
let stop: () => void = () => {};

async function details(subject: string) {
  await vi.waitFor(() => expect(commit(subject)).not.toBe(''));
  const id = commit(subject);
  show(CommitDetails, { projectId: ATLAS, repo, id });
  await repo.needCommit(id);
  await settle();
}

describe('a commit', () => {
  it('says who wrote it with whom and when on one line, and its body leaves out their trailers', async () => {
    await details('Portability audit and plan');
    expect(words('[data-git-co-authors]')).toBe('Lee Park and Sam Reed');
    expect(words('[data-git-author]')).toMatch(/^\S.* with Lee Park and Sam Reed · .+ ago$/u);
    // No table of facts: no names of rows.
    expect($('[data-git-details]').textContent).not.toMatch(/Author|Co-authors?|Hash/u);
    expect($('[data-git-details]').textContent).not.toContain('Co-authored-by');
    expect($('[data-git-details]').textContent).toContain('Every call to the OS goes through');
  });

  it('shows three lines of its body until more is asked for', async () => {
    // Its text is taller than its three lines.
    const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.matches('[data-git-body]') ? 120 : 0;
    });
    await details('Portability audit and plan');
    tall.mockRestore();
    expect($('[data-git-body]').classList).toContain('line-clamp-3');
    $('[data-git-body-more]').click();
    await settle();
    expect($('[data-git-body]').classList).not.toContain('line-clamp-3');
    expect(words('[data-git-body-more]')).toBe('Show less');
  });

  it('leaves out the trailer over git’s comment lines, and shows those lines only when opened', async () => {
    await details('Merge task/portability');
    expect(words('[data-git-co-authors]')).toBe('Kim');
    const text = () => $('[data-git-details]').textContent ?? '';
    expect(text()).not.toContain('Co-Authored-By');
    expect(text()).not.toContain('Conflicts');
    expect(all('[data-git-body]')).toHaveLength(0);
    expect(words('[data-git-body-more]')).toBe('Show more');
    $('[data-git-body-more]').click();
    await settle();
    expect(words('[data-git-body-comments]')).toMatch(/^# Conflicts: #\s+Cargo\.toml/u);
    expect(text()).not.toContain('Co-Authored-By');
  });

  it('has one co-author by that name', async () => {
    await details('Clamp terminal resize to the runtime limits');
    expect(words('[data-git-co-authors]')).toBe('Kim');
  });

  it('leaves the names at it to the graph, and has its hash and its parent on one line', async () => {
    await details('Clamp terminal resize to the runtime limits');
    expect(all('[data-git-details] [data-ref]')).toHaveLength(0);
    expect(all('[data-git-merge]')).toHaveLength(0);
    expect(words('[data-git-details] [data-git-parent]')).toMatch(/^[0-9a-f]{7}$/u);
    expect(words('[data-git-facts] > p:last-child')).toMatch(/^[0-9a-f]{7} · Parent [0-9a-f]{7}$/u);
    // Two lines: who and when, then the hash; a merge's line is not there.
    expect(all('[data-git-facts] > p')).toHaveLength(2);
  });

  it('says on its own line what a merge took in and where, and its parents by their hashes', async () => {
    await details('Merge task/portability');
    expect(words('[data-git-merge]')).toBe('Merged task/portability into main · 1 commit');
    expect(all('[data-git-merge] [data-git-merge-branch]').map((b) => b.dataset.gitMergeBranch)).toEqual([
      'task/portability',
      'main',
    ]);
    expect(words('[data-git-details] h2')).toBe('Merge task/portability');
    expect(words('[data-git-facts] > p:last-child')).toMatch(/^[0-9a-f]{7} · Parents/u);
    expect(all('[data-git-facts] [data-git-parent]').map((p) => p.textContent?.trim())).toEqual([
      expect.stringMatching(/^[0-9a-f]{7}$/u),
      expect.stringMatching(/^[0-9a-f]{7}$/u),
    ]);
    expect(all('[data-git-no-branch]')).toHaveLength(0);
    expect(words('[data-git-brought-in]')).toBe('1 commit');
    expect(words('[data-git-files-against]')).toBe('Against main before the merge');
    // The names alone: no mark of their lines' colours before any of them.
    expect(all('[data-git-details] [style*="--lane-"]')).toHaveLength(0);
    expect($('[data-git-merge-branch="main"]').children).toHaveLength(1);
  });

  it('holds its author’s picture from the connected host, as the graph does', async () => {
    await details('Clamp terminal resize to the runtime limits');
    await vi.waitFor(() =>
      expect($('[data-git-author] img[data-photo]').getAttribute('src')).toMatch(/^data:image\/svg/u),
    );
    // Kim, its co-author, has no picture there: the one their address makes.
    expect(all('[data-git-co-authors] img[data-photo]')).toHaveLength(0);
  });

  it('counts its files and their lines at the head of the card', async () => {
    await details('Portability audit and plan');
    expect(words('[data-git-files] section > div:first-child, [data-git-files] > div:first-child')).toContain(
      'Files 9 · +153 −42',
    );
  });
});

describe('the files as a tree', () => {
  it('is a choice kept for every commit; folders fold, and the keys go through the rows', async () => {
    await details('Portability audit and plan');
    expect(document.querySelector('[data-git-tree]')).toBeNull();
    const tree = all('[data-git-files-shape] [role="radio"]').find(
      (r) => r.getAttribute('aria-label') === 'Tree',
    );
    tree?.click();
    await settle();
    expect(gitUi.filesTree).toBe(true);
    const box = $('[data-git-tree]');
    const folders = () => all('[data-git-tree] [data-tree-folder]').map((f) => f.textContent?.trim());
    expect(folders()).toEqual([
      'apps/desktop/src-tauri/src/platform',
      'crates',
      'adapter/src',
      'pty/src',
      'docs/portability',
      'scripts',
    ]);
    // The keys: down to `crates`, Left folds it, Right opens it again.
    box.focus();
    await press('ArrowDown');
    await press('ArrowDown');
    await press('ArrowDown');
    expect(box.getAttribute('aria-activedescendant')).toBe($('[data-tree-folder="crates"]').id);
    await press('ArrowLeft');
    expect($('[data-tree-folder="crates"]').getAttribute('aria-expanded')).toBe('false');
    expect(folders()).not.toContain('pty/src');
    await press('ArrowRight');
    expect(folders()).toContain('pty/src');
    // Another commit shows its files as a tree too.
    await cleanup();
    await details('Clamp terminal resize to the runtime limits');
    expect(document.querySelector('[data-git-tree]')).not.toBeNull();
  });

  it('opens a file’s diff on a click, and a click on that file brings the graph back', async () => {
    setFilesTree(true);
    await details('Portability audit and plan');
    const row = () => all('[data-git-tree] [data-file-row]').find((r) => r.textContent?.includes('unix.rs'));
    row()?.click();
    await settle();
    expect(repo.centre?.source).toMatchObject({ kind: 'commit', path: 'crates/pty/src/unix.rs' });
    expect(row()?.getAttribute('aria-selected')).toBe('true');
    row()?.click();
    await settle();
    expect(repo.centre).toBeNull();
  });
});

describe('several commits', () => {
  it('say what they are on, by whom, their files together and what their menu offers', async () => {
    const ids = [commit('Stage by hunk in the Git panel'), commit('Commit box keeps the draft')];
    show(CommitsSummary, { projectId: ATLAS, repo, ids });
    await Promise.all(ids.map((id) => repo.needCommit(id)));
    await settle();
    // How many: the pane's head says it.
    expect(all('[data-git-several] h2')).toHaveLength(0);
    expect(words('[data-git-several-facts]')).toMatch(/^on task\/git-hunks · Kim · /u);
    expect(all('[data-git-several] [data-file-row]').map((r) => r.dataset.fileRow)).toEqual([
      'staged src/lib.rs',
    ]);
    expect(words('[data-git-several] [data-git-files-count]')).toBe('1');
    expect(words('[data-git-several-menu]')).toBe(
      'Right-click a selected row: Cherry-pick 2 commits, Copy hashes.',
    );
  });

  it('that are one run of a line are one diff from before the oldest; others say which diff shows', async () => {
    const byId = new Map(repo.graph.commits.map((c) => [c.id, c]));
    const below = (id: string) => byId.get(byId.get(id)?.parents[0] ?? '');
    // Three on one line, each of one parent and with files of its own.
    const views = await Promise.all(repo.graph.commits.map((c) => repo.needCommit(c.id)));
    const files = new Map(views.flatMap((v) => (v ? [[v.id, v.files.length]] : [])));
    const top = repo.graph.commits.find((c) => {
      const [p, g] = [below(c.id), below(below(c.id)?.id ?? '')];
      return [c, p, g].every((x) => x && x.parents.length === 1 && (files.get(x.id) ?? 0) > 0);
    });
    const parent = top && below(top.id);
    const grand = parent && below(parent.id);
    if (!top || !parent || !grand) throw new Error('no line of three');
    const short = (id: string) => id.slice(0, 7);
    const diffShows = () => $('[data-git-several-diff]').dataset.gitSeveralDiff;

    show(CommitsSummary, { projectId: ATLAS, repo, ids: [top.id, parent.id] });
    await vi.waitFor(() => expect(diffShows()).toBe('range'));
    expect(words('[data-git-several-diff]')).toBe(
      `One run of commits: a file shows what they changed together, from before ${short(parent.id)} to ${short(top.id)}.`,
    );
    $('[data-git-several] [data-file-row] button').click();
    await settle();
    expect(repo.centre?.source).toMatchObject({ kind: 'range', oldest: parent.id, id: top.id });
    repo.centre = null;
    await cleanup();

    // A commit between them left out: not one run.
    show(CommitsSummary, { projectId: ATLAS, repo, ids: [top.id, grand.id] });
    await vi.waitFor(() => expect(diffShows()).toBe('apart'));
    expect(words('[data-git-several-diff]')).toBe(
      'Not one run of commits: a file shows its change in the newest of them that changed it.',
    );
    $('[data-git-several] [data-file-row] button').click();
    await settle();
    // Read anew: the narrowing of `repo.centre = null` above does not know the click set it.
    const centre = () => repo.centre;
    expect(centre()?.source.kind).toBe('commit');
  });
});

describe('a stash', () => {
  it('has its actions under its title, before its files: Pop first, Apply, Drop apart and asked first', async () => {
    await vi.waitFor(() => expect(repo.refs?.stashes.length).toBeGreaterThan(0));
    const stash = repo.refs?.stashes[0];
    if (!stash) throw new Error('no stash');
    show(StashDetails, { projectId: ATLAS, repo, oid: stash.oid });
    await repo.needCommit(stash.oid);
    await settle();
    const bar = $('[data-git-stash-actions]');
    // In the head, under the title and its line; the files after it.
    expect(bar.parentElement?.querySelector('h2')).not.toBeNull();
    await vi.waitFor(() => expect(all('[data-git-stash] [data-file-row]').length).toBeGreaterThan(0));
    const file = all('[data-git-stash] [data-file-row]')[0] as HTMLElement;
    expect(bar.compareDocumentPosition(file) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const acts = all('[data-git-stash-actions] [data-git-stash-act]');
    expect(acts.map((b) => b.dataset.gitStashAct)).toEqual(['pop', 'apply', 'drop']);
    expect(words('[data-git-stash-act="pop"]')).toBe('Pop');
    expect($('[data-git-stash-act="pop"]').className).toContain('bg-primary');
    expect(words('[data-git-stash-act="apply"]')).toBe('Apply');
    // Drop is an icon named by its label, and only asks.
    const drop = $('[data-git-stash-act="drop"]');
    expect(drop.getAttribute('aria-label')).toBe('Drop');
    expect(drop.dataset.iconButton).toBe('danger');
    const acted = vi.spyOn(repo, 'act');
    drop.click();
    await settle();
    expect(gitDialogs.shown).toMatchObject({ kind: 'dropStash', stash: { oid: stash.oid } });
    expect(acted).not.toHaveBeenCalled();
    gitDialogs.close();
  });
});
