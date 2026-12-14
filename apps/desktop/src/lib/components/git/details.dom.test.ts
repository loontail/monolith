// The commit pane in a DOM: a commit from its subject down (its body of six lines that flow, a list's
// items hanging, git's conflicts by how many files; who with whom and when; its facts, a section: its
// hash, what a merge took in and where, its parents, the names at it; its files, the next section, a
// line between the two), the co-authors' trailers not twice, the author's picture from the host, its files as a list with their folders or
// as their tree, the choice kept for every commit, the tree's keys; several commits with what they
// are on, by whom, their files together and what their menu offers; a stash's facts.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git, setFilesTree } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { gitUi } from '$lib/git/ui.svelte';
import { $, AFTER_SECTION, all, cleanup, press, settle, show } from '@monolith/design-system/dom';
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
  it('reads from its subject down: its body, who and when, then its facts and its files, a line between', async () => {
    await details('Portability audit and plan');
    const order = [
      '[data-git-details] h2',
      '[data-git-body]',
      '[data-git-who]',
      '[data-git-facts]',
      '[data-git-files]',
    ].map((selector) => $(selector));
    for (const [a, b] of order.slice(1).map((el, i) => [order[i], el] as const))
      expect((a?.compareDocumentPosition(b as Node) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect($('[data-git-details] h2').className).toContain('text-subject');
    // What it says and who wrote it on the column's ground, no section; its facts and its files each a
    // section on the same ground, the line between them theme.css's (none over the facts), no rule
    // of their own.
    expect($('[data-git-who]').closest('[data-group-section]')).toBeNull();
    expect($('[data-git-facts]').hasAttribute('data-group-section')).toBe(true);
    expect($('[data-git-files]').hasAttribute('data-group-section')).toBe(true);
    expect($('[data-git-facts]').nextElementSibling?.contains($('[data-git-files]'))).toBe(true);
    expect($('[data-git-facts]').matches(AFTER_SECTION)).toBe(false);
    expect($('[data-git-files]').matches(AFTER_SECTION)).toBe(true);
    expect(all('[data-git-details] hr, [data-git-rule]')).toHaveLength(0);
    expect($('[data-git-files]').nextElementSibling).toBeNull();
    expect($('[data-git-details]').dataset.panelBody).toBe('sections');
  });

  it('says who wrote it with whom on one line, when on the next, and its body leaves out their trailers', async () => {
    await details('Portability audit and plan');
    expect(words('[data-git-co-authors]')).toBe('Lee Park and Sam Reed');
    expect(words('[data-git-author]')).toBe('Kim with Lee Park and Sam Reed');
    expect(words('[data-git-when]')).toMatch(/^\d+ h ago · \d{1,2} [A-Z][a-z]{2,3} \d{4}, \d{2}:\d{2}$/u);
    // The author's face beside both lines.
    expect($('[data-git-who] > [data-identity]').style.width).toBe('32px');
    expect($('[data-git-details]').textContent).not.toContain('Co-authored-by');
    expect($('[data-git-details]').textContent).toContain('Every call to the OS goes through');
  });

  it('shows six lines of its body until more is asked for, a line of a list hanging under its words', async () => {
    // Its text is taller than its six lines.
    const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.matches('[data-git-body]') ? 400 : 0;
    });
    await details('Portability audit and plan');
    tall.mockRestore();
    expect($('[data-git-body]').classList).toContain('line-clamp-6');
    expect(words('[data-git-body-more]')).toBe('Show more');
    const items = all('[data-git-body] [data-git-body-item]');
    expect(items.map((item) => item.querySelector('span')?.textContent?.trim())).toEqual(['•', '•', '•']);
    expect(items.every((item) => item.style.textIndent === 'calc(-1 * var(--hang))')).toBe(true);
    // Its blocks are plain blocks the clamp sees into; a paragraph stands 6 px under the one before, an
    // item 2, closed as open.
    const blocks = () => [...$('[data-git-body]').children];
    expect(blocks().map((b) => b.tagName)).toEqual(['P', 'P', 'P', 'P', 'P']);
    const air = () => blocks().map((b) => b.className.match(/\bmt-[\d.]+\b/u)?.[0] ?? '');
    expect(air()).toEqual(['', 'mt-1.5', 'mt-0.5', 'mt-0.5', 'mt-0.5']);
    $('[data-git-body-more]').click();
    await settle();
    expect($('[data-git-body]').classList).not.toContain('line-clamp-6');
    expect(words('[data-git-body-more]')).toBe('Show less');
    expect($('[data-git-body-more]').getAttribute('aria-expanded')).toBe('true');
    expect(air()).toEqual(['', 'mt-1.5', 'mt-0.5', 'mt-0.5', 'mt-0.5']);
  });

  it('says a body of git’s conflicts alone by how many files, and lists them when opened', async () => {
    await details('Merge task/portability');
    expect(words('[data-git-co-authors]')).toBe('Kim');
    const text = () => $('[data-git-details]').textContent ?? '';
    expect(text()).not.toContain('Co-Authored-By');
    expect(text()).not.toContain('Conflicts:');
    expect(all('[data-git-body]')).toHaveLength(0);
    expect(words('[data-git-body-more]')).toBe('Resolved conflicts in 6 files');
    $('[data-git-body-more]').click();
    await settle();
    expect(all('[data-git-conflicts] [data-git-conflict]').map((f) => f.dataset.gitConflict)).toEqual([
      'Cargo.toml',
      'apps/desktop/src-tauri/src/platform/mod.rs',
      'crates/adapter/src/env.rs',
      'crates/pty/src/conpty.rs',
      'docs/portability/plan.md',
      'scripts/check.ps1',
    ]);
    // No "#" of git's in sight, and nothing else it wrote.
    expect(text()).not.toContain('#');
    expect(all('[data-git-body-comments]')).toHaveLength(0);
    // The button stays over them, and says what they are.
    expect(words('[data-git-body-more]')).toBe('Resolved conflicts in 6 files');
    expect($('[data-git-body-more]').getAttribute('aria-expanded')).toBe('true');
    expect(
      $('[data-git-body-more]').compareDocumentPosition($('[data-git-conflicts]')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(text()).not.toContain('Co-Authored-By');
  });

  it('has one co-author by that name', async () => {
    await details('Clamp terminal resize to the runtime limits');
    expect(words('[data-git-co-authors]')).toBe('Kim');
  });

  it('has its facts in a section: its whole hash to copy, its parent by its hash and subject, the names at it', async () => {
    await details('Clamp terminal resize to the runtime limits');
    const id = commit('Clamp terminal resize to the runtime limits');
    const facts = () => all('[data-git-facts] [data-git-fact]');
    expect(facts().map((f) => f.dataset.gitFact)).toEqual(['hash', 'parents', 'refs']);
    // No names of the facts: an icon each, which a screen reader says.
    expect(all('[data-git-facts] dt')).toHaveLength(0);
    expect(
      all('[data-git-facts] [role="img"]')
        .filter((i) => !i.closest('[data-ref]'))
        .map((i) => i.getAttribute('aria-label')),
    ).toEqual(['Hash', 'Parent', 'Refs']);
    expect(all('[data-git-merge]')).toHaveLength(0);
    // The whole hash, its short part bright, and the button that copies it.
    expect(words('[data-git-fact="hash"] [data-git-sha]')).toBe(id);
    expect($('[data-git-fact="hash"] [data-git-sha] > span').textContent).toBe(id.slice(0, 7));
    expect($('[data-git-copy-hash]').getAttribute('aria-label')).toBe('Copy the hash');
    const parent = $('[data-git-fact="parents"] [data-git-parent]');
    expect(words('[data-git-parent] [data-git-parent-hash]')).toMatch(/^[0-9a-f]{7}$/u);
    expect(words('[data-git-parent]')).toMatch(/^[0-9a-f]{7} Add a resize test$/u);
    parent.click();
    await settle();
    expect(repo.selection).toEqual({ kind: 'commit', id: parent.dataset.gitParent });
    // HEAD's branch, whole and in its own colour, not its line's.
    const pills = all('[data-git-fact="refs"] [data-ref]');
    expect(pills.map((p) => p.dataset.gitRef)).toEqual(['refs/heads/main']);
    // Not marked as the refs column, which F6 and the branch switcher find by its mark.
    expect(all('[data-git-details] [data-git-refs]')).toHaveLength(0);
    expect(all('[data-git-details] [style*="--lane-"]')).toHaveLength(0);
    pills[0]?.click();
    await settle();
    expect(repo.ref).toBe('local main');
  });

  it('says what a merge took in and where, how many commits came, and each parent', async () => {
    await details('Merge task/portability');
    expect(all('[data-git-facts] [data-git-fact]').map((f) => f.dataset.gitFact)).toEqual([
      'hash',
      'merged',
      'parents',
      'refs',
    ]);
    expect($('[data-git-fact="merged"] [role="img"]').getAttribute('aria-label')).toBe('Merged');
    expect(words('[data-git-merge]')).toBe('task/portability into main');
    expect(all('[data-git-merge] [data-git-merge-branch]').map((b) => b.dataset.gitMergeBranch)).toEqual([
      'task/portability',
      'main',
    ]);
    expect(words('[data-git-details] h2')).toBe('Merge task/portability');
    expect($('[data-git-parent] [role="img"]').getAttribute('aria-label')).toBe('Parents');
    expect(
      all('[data-git-facts] [data-git-parent]').map((p) => p.textContent?.replace(/\s+/gu, ' ').trim()),
    ).toEqual([
      expect.stringMatching(/^[0-9a-f]{7} Renumber the viewer ADR$/u),
      expect.stringMatching(/^[0-9a-f]{7} Portability audit and plan$/u),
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
      expect($('[data-git-who] img[data-photo]').getAttribute('src')).toMatch(/^data:image\/svg/u),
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
    // What their files show and what the menu has are a section after their files, so a line parts them.
    const sections = all('[data-git-several] [data-group-section]');
    expect(sections.map((s) => s.hasAttribute('data-git-files'))).toEqual([false, true, false]);
    const notes = sections[2];
    expect(notes?.hasAttribute('data-git-several-notes')).toBe(true);
    expect(notes?.querySelector('[data-git-several-diff]')).not.toBeNull();
    expect(notes?.querySelector('[data-git-several-menu]')).not.toBeNull();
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
  it('has where and when it was made in a section, then its files’; what it does is the head’s', async () => {
    await vi.waitFor(() => expect(repo.refs?.stashes.length).toBeGreaterThan(0));
    const stash = repo.refs?.stashes.find((s) => s.branch !== null && s.base);
    if (!stash?.base || stash.branch === null) throw new Error('no stash');
    show(StashDetails, { projectId: ATLAS, repo, oid: stash.oid });
    await repo.needCommit(stash.oid);
    await settle();
    expect(words('[data-git-stash] h2')).toBe(stash.message);
    expect($('[data-git-stash] h2').className).toContain('text-subject');
    expect(all('[data-git-facts] [role="img"]').map((i) => i.getAttribute('aria-label'))).toEqual([
      'On',
      'Made',
    ]);
    expect($('[data-git-facts]').hasAttribute('data-group-section')).toBe(true);
    expect(words('[data-git-stash-on]')).toBe(`${stash.branch} at ${stash.base.slice(0, 7)}`);
    expect(words('[data-git-stash-made]')).toMatch(/^.+ ago · \d{1,2} [A-Z][a-z]{2,3} \d{4}, \d{2}:\d{2}$/u);
    await vi.waitFor(() => expect(all('[data-git-stash] [data-file-row]').length).toBeGreaterThan(0));
    expect(all('[data-git-stash] [data-git-rule]')).toHaveLength(0);
    expect($('[data-git-facts]').nextElementSibling?.contains($('[data-git-stash] [data-git-files]'))).toBe(
      true,
    );
    expect($('[data-git-stash] [data-git-files]').matches(AFTER_SECTION)).toBe(true);
    // No actions of its own: Pop, Apply and its menu stand in the pane's head.
    expect(
      all('[data-git-stash] [data-git-stash-act], [data-git-stash] button[data-icon-button]'),
    ).toHaveLength(0);
    // The commit it was made on, a link to it.
    $('[data-git-stash-base]').click();
    await settle();
    expect(repo.selection).toEqual({ kind: 'commit', id: stash.base });
  });
});
