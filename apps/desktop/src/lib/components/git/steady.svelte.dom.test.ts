// The Git views keep what they show for a moment while the next is read, then a spinner in its
// place: a commit, a stash or several commits picked, a file opened in the graph's place, another
// file's diff, another file's history, the commits Find keeps and another checkout leave what showed
// on screen, as it was, and past the moment it gives way (unseen where it stands, or gone from a list)
// to a spinner, until the next is here, which then shows at once. Commit details shows nothing over
// the uncommitted changes.

import { flushSync, mount, unmount, type Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git, setFilesTree } from '$lib/git';
import { gitApi, gitBindings, useGitApi, type DiffSource, type GitApi } from '$lib/git/api';
import { forgetDiffs } from '$lib/git/diff/doc.svelte';
import { ROW } from '$lib/git/graph/paths';
import type { RepoState } from '$lib/git/repo.svelte';
import { $ as one, all, cleanup, settle, show } from '@monolith/design-system/dom';
import HarnessOf from './CentreHarness.svelte';
import ColumnOf from './CommitColumn.svelte';
import HistoryOf from './FileHistory.svelte';
import TabOf from './GitTab.svelte';
import PanelOf from './panel/ChangesPanel.svelte';

type View = Component<Record<string, unknown>>;
const CommitColumn = ColumnOf as unknown as View;
const CentreHarness = HarnessOf as unknown as View;
const FileHistory = HistoryOf as unknown as View;
const GitTab = TabOf as unknown as View;
const ChangesPanel = PanelOf as unknown as View;

/**
 * The answers of `name` wait until `open` lets them through, as a slow git's: what the views show
 * between the ask and the answer can be seen.
 */
function gate<K extends keyof GitApi>(...names: K[]) {
  const keys = Object.keys(gitBindings) as (keyof GitApi)[];
  const now = Object.fromEntries(keys.map((k) => [k, gitApi[k]])) as unknown as GitApi;
  const waiting: (() => void)[] = [];
  let shut = true;
  const held =
    (call: (...args: never[]) => Promise<unknown>) =>
    async (...args: never[]) => {
      const answer = await call(...args);
      if (shut) await new Promise<void>((done) => waiting.push(done));
      return answer;
    };
  const over = Object.fromEntries(
    names.map((name) => [name, held(now[name] as unknown as (...args: never[]) => Promise<unknown>)]),
  );
  useGitApi({ ...now, ...over });
  return {
    /** Answers that wait. */
    get waiting() {
      return waiting.length;
    },
    async open() {
      shut = false;
      for (const done of waiting.splice(0)) done();
      await settle();
    },
  };
}

let repo: RepoState;
let stop = () => {};
/** A commit that was not read yet. */
const unread = () => repo.graph.commits.find((c) => !c.stash && repo.commitOf(c.id) === null)?.id ?? '';
/** The waits of the views' own: not the spinner in place of what showed past the moment. */
const loaders = () => all('[data-state-view="loading"]:not([data-steady-late])').length;
/** The spinners in place of what showed, once the moment passed. */
const late = () => all('[data-steady-late]').length;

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
  await vi.waitFor(() => expect(repo.graph.commits.length).toBeGreaterThan(10));
  setFilesTree(false);
});
afterEach(async () => {
  stop();
  repo.centre = null;
  forgetDiffs();
  await cleanup();
});

/** Two text files a commit changed, as the centre shows them. */
async function twoFiles(): Promise<[DiffSource, DiffSource]> {
  for (const c of repo.graph.commits) {
    if (c.stash) continue;
    const view = await repo.needCommit(c.id);
    const texts = (view?.files ?? []).filter((f) => /\.(rs|ts|md|toml)$/u.test(f.path) && f.letter === 'M');
    const [a, b] = texts;
    if (a && b)
      return [
        { kind: 'commit', id: c.id, path: a.path, from: null },
        { kind: 'commit', id: c.id, path: b.path, from: null },
      ];
  }
  throw new Error('no commit changed two texts');
}

describe('the commit column', () => {
  it('keeps the commit that shows while another is read, then a spinner, then the other from its top', async () => {
    const a = unread();
    await repo.needCommit(a);
    const b = unread();
    show(CommitColumn, { projectId: ATLAS, repo });
    repo.select({ kind: 'commit', id: a });
    await repo.needCommit(a);
    await settle();
    expect(one('[data-git-details]').dataset.gitDetails).toBe(a);
    const slow = gate('gitCommitView');
    repo.select({ kind: 'commit', id: b });
    await settle();
    expect(slow.waiting).toBe(1);
    expect([one('[data-git-details]').dataset.gitDetails, loaders()]).toEqual([a, 0]);
    expect(one('[data-git-column] [data-steady]').dataset.steady).toBe('pending');
    // Past the moment it gives way, laid out still, unseen, to one spinner over it.
    await vi.waitFor(() => expect(late()).toBe(1));
    const box = one('[data-git-column] [data-steady]');
    expect([one('[data-git-details]').dataset.gitDetails, box.classList.contains('give-way')]).toEqual([
      a,
      true,
    ]);
    await slow.open();
    expect(all('[data-git-details]').map((d) => d.dataset.gitDetails)).toEqual([b]);
    expect([box.dataset.steady, box.classList.contains('give-way'), late()]).toEqual(['ready', false, 0]);
  });

  it('shows nothing over the uncommitted changes, and the first commit picked under its head as it is read', async () => {
    repo.select({ kind: 'work' });
    show(CommitColumn, { projectId: ATLAS, repo });
    await settle();
    expect([all('[data-git-pane]').length, all('[data-git-column-head]').length]).toEqual([0, 0]);
    const slow = gate('gitCommitView');
    const id = unread();
    repo.select({ kind: 'commit', id });
    await settle();
    // Its head says what comes; under it nothing yet, no wait drawn.
    expect(one('[data-git-column-head] [data-cut-text]').textContent?.trim()).toBe('Commit');
    expect([all('[data-git-details]').length, loaders()]).toEqual([0, 0]);
    expect(one('[data-git-column] [data-steady]').dataset.steady).toBe('pending');
    await slow.open();
    expect(one('[data-git-details]').dataset.gitDetails).toBe(id);
    // A commit shown, then the changes, then one not read yet: the first does not come back.
    repo.select({ kind: 'work' });
    await settle();
    const again = gate('gitCommitView');
    const next = unread();
    repo.select({ kind: 'commit', id: next });
    await settle();
    expect(again.waiting).toBe(1);
    expect(all('[data-git-details]')).toHaveLength(0);
    await again.open();
    expect(one('[data-git-details]').dataset.gitDetails).toBe(next);
  });

  it('keeps several commits while one more is read, and a commit while several are', async () => {
    const ids = repo.graph.commits.filter((c) => !c.stash && c.parents.length === 1).map((c) => c.id);
    const [first, second] = [ids[0] ?? '', ids[1] ?? ''];
    const third =
      repo.graph.commits.find(
        (c) => !c.stash && ![first, second].includes(c.id) && repo.commitOf(c.id) === null,
      )?.id ?? '';
    show(CommitColumn, { projectId: ATLAS, repo });
    repo.select({ kind: 'commits', ids: [first, second], id: second, anchor: first });
    await vi.waitFor(() => expect(all('[data-git-several-diff]')).toHaveLength(1));
    const before = all('[data-git-column] [data-file-row]').map((r) => r.dataset.fileRow);
    expect(before.length).toBeGreaterThan(0);
    const slow = gate('gitCommitView', 'gitRangeView');
    repo.select({ kind: 'commits', ids: [first, second, third], id: third, anchor: first });
    await settle();
    expect(slow.waiting).toBeGreaterThan(0);
    // The two, as they were: their rows and their files.
    expect(all('[data-git-several-row]')).toHaveLength(2);
    expect(all('[data-git-column] [data-file-row]').map((r) => r.dataset.fileRow)).toEqual(before);
    expect([all('[data-git-several-reading]').length, loaders()]).toEqual([0, 0]);
    await slow.open();
    await vi.waitFor(() => expect(all('[data-git-several-row]')).toHaveLength(3));
    expect(all('[data-git-several-diff]')).toHaveLength(1);
    // From a commit to several not read yet: the commit stays until their files are.
    const [a, b] = [unread(), ''];
    await repo.needCommit(a);
    repo.select({ kind: 'commit', id: a });
    await settle();
    const more = gate('gitCommitView', 'gitRangeView');
    const others = repo.graph.commits.filter((c) => !c.stash && repo.commitOf(c.id) === null).slice(0, 2);
    repo.select({
      kind: 'commits',
      ids: others.map((c) => c.id),
      id: others[1]?.id ?? b,
      anchor: others[0]?.id ?? b,
    });
    await settle();
    expect(more.waiting).toBeGreaterThan(0);
    expect([one('[data-git-details]').dataset.gitDetails, all('[data-git-several]').length]).toEqual([a, 0]);
    await more.open();
    await vi.waitFor(() => expect(all('[data-git-several]')).toHaveLength(1));
  });
});

describe('the file in place of the graph', () => {
  it('keeps the file that shows while another is read, then a spinner under the other’s header', async () => {
    const [a, b] = await twoFiles();
    repo.open(a);
    show(CentreHarness, { projectId: ATLAS });
    await vi.waitFor(() => expect(all(`[data-git-diff="${a.path}"] [data-git-diff-rows]`)).toHaveLength(1));
    const name = (path: string) => path.split('/').pop();
    expect(one('[data-git-file-name]').textContent).toBe(name(a.path));
    const slow = gate('gitDiff');
    repo.open(b);
    await settle();
    expect(slow.waiting).toBeGreaterThan(0);
    expect([one('[data-git-diff]').dataset.gitDiff, loaders()]).toEqual([a.path, 0]);
    expect(one('[data-git-diff] [data-steady]').dataset.steady).toBe('pending');
    // Past the moment the diff gives way, unseen where it stands, to a spinner; the header names the
    // other.
    await vi.waitFor(() => expect(late()).toBe(1));
    expect([
      one('[data-git-diff] [data-steady]').classList.contains('give-way'),
      one('[data-git-file]').dataset.gitFile,
      one('[data-git-file-name]').textContent,
    ]).toEqual([true, b.path, name(b.path)]);
    await slow.open();
    await vi.waitFor(() => expect(one('[data-git-diff]').dataset.gitDiff).toBe(b.path));
    expect([one('[data-git-file]').dataset.gitFile, one('[data-git-file-name]').textContent]).toEqual([
      b.path,
      name(b.path),
    ]);
  });
});

describe('a file opened in the graph’s place', () => {
  /** The Git tab, its rows scrolled down to `place` px (0: as they come). */
  async function scrolled(place: number) {
    const tab = { id: 'git-atlas', kind: 'git', title: '', projectId: ATLAS };
    show(GitTab, { tab, visible: true });
    await vi.waitFor(() => expect(Number(one('[data-git-graph]').dataset.gitCommits)).toBeGreaterThan(10));
    if (place === 0) return;
    const box = one('[data-git-rows]');
    box.scrollTop = place;
    box.dispatchEvent(new Event('scroll'));
    await settle();
  }

  it('leaves the graph for a moment, then a spinner, until the file is read, which takes its place', async () => {
    const [a] = await twoFiles();
    const place = 5 * ROW + 7;
    await scrolled(place);
    const seen = () =>
      all('[data-state-view="loading"]:not([data-steady-late])').filter((el) => !el.closest('[inert]'))
        .length;
    const slow = gate('gitDiff');
    repo.open(a);
    await settle();
    expect(slow.waiting).toBeGreaterThan(0);
    // The graph, scrolled as it was; the file laid out unseen under it.
    expect([all('[data-git-rows]').length, one('[data-git-rows]').scrollTop, seen()]).toEqual([1, place, 0]);
    expect(one('[data-git-file-coming]').hasAttribute('inert')).toBe(true);
    expect(one('[data-git-middle] > [data-steady]').dataset.steady).toBe('pending');
    // Past the moment the graph gives way, scrolled as it was, unseen, to a spinner over it.
    await vi.waitFor(() =>
      expect(all('[data-git-middle] > [data-steady] > [data-steady-late]')).toHaveLength(1),
    );
    expect([
      one('[data-git-rows]').scrollTop,
      one('[data-git-middle] > [data-steady]').classList.contains('give-way'),
    ]).toEqual([place, true]);
    await slow.open();
    await vi.waitFor(() => expect(all('[data-git-rows]')).toHaveLength(0));
    expect([all('[data-git-file-coming]').length, all(`[data-git-diff="${a.path}"]`).length]).toEqual([0, 1]);
    // Read before: in its place at once.
    repo.back();
    await settle();
    repo.open(a);
    await settle();
    expect([all('[data-git-rows]').length, all(`[data-git-diff="${a.path}"]`).length]).toEqual([0, 1]);
  });

  it('gives the graph back where it was', async () => {
    const [a] = await twoFiles();
    const place = 7 * ROW + 5;
    await scrolled(place);
    repo.open(a);
    await vi.waitFor(() => expect(all('[data-git-rows]')).toHaveLength(0));
    repo.back();
    await settle();
    expect(one('[data-git-rows]').scrollTop).toBe(place);
    // Shown anew, it starts at its top.
    await cleanup();
    await scrolled(0);
    await settle();
    expect(one('[data-git-rows]').scrollTop).toBe(0);
  });
});

describe('a file’s history', () => {
  it('keeps the commits that show while another file’s are read', async () => {
    const [a, b] = await twoFiles();
    const props = $state({ repoId: repo.id, path: a.path, rev: null, onpick: () => {} });
    const view = mount(FileHistory, { target: document.body, props });
    try {
      flushSync();
      await vi.waitFor(() => expect(all('[data-git-history-row]').length).toBeGreaterThan(0));
      const before = all('[data-git-history-row]').length;
      const slow = gate('gitFileHistory');
      props.path = b.path;
      await settle();
      expect(slow.waiting).toBe(1);
      expect([before > 0, loaders()]).toEqual([true, 0]);
      expect(one('[data-git-history]').dataset.gitHistory).toBe(a.path);
      // Past the moment its rows give way to a spinner over their place: laid out still, unseen once
      // it faded in.
      await vi.waitFor(() => expect(late()).toBe(1));
      expect([
        all('[data-git-history-row]').length,
        one('[data-ruled-rows]').classList.contains('give-way'),
      ]).toEqual([before, true]);
      await slow.open();
      expect(one('[data-git-history]').dataset.gitHistory).toBe(b.path);
      expect(all('[data-git-history-row]').length).toBeGreaterThan(0);
    } finally {
      await unmount(view);
    }
  });
});

describe('another checkout', () => {
  /** The six repositories of the atlas' project, the atlas shown. */
  async function several() {
    stop();
    await installDevMocks('ref,git-repos');
    await git.rescan(ATLAS);
    const views = git.project(ATLAS).repos;
    const atlas = views.find((r) => r.name === 'atlas');
    // One that was not read yet.
    const other = views.find(
      (r) => r.name !== 'atlas' && r.kind !== 'worktree' && r.problem === null && !git.repo(r.id)?.detail,
    );
    if (!atlas || !other) throw new Error('no second repository');
    git.pick(ATLAS, atlas.id);
    return { atlas, other };
  }

  it('in the Git tab keeps the one that shows for a moment, then a spinner in its island, until the other is read', async () => {
    const { atlas, other } = await several();
    const tab = { id: 'git-atlas', kind: 'git', title: '', projectId: ATLAS };
    show(GitTab, { tab, visible: true });
    await vi.waitFor(() => expect(Number(one('[data-git-graph]').dataset.gitCommits)).toBeGreaterThan(10));
    const rows = all('[data-git-row]').length;
    const slow = gate('gitRepo', 'gitRefs');
    git.pick(ATLAS, other.id);
    await settle();
    expect(slow.waiting).toBeGreaterThan(0);
    expect([all('[data-git-row]').length, loaders(), git.repo(atlas.id)?.graph.commits.length]).toEqual([
      rows,
      0,
      Number(one('[data-git-graph]').dataset.gitCommits),
    ]);
    expect(one('[data-git-tab] [data-steady]').dataset.steady).toBe('pending');
    // Past the moment what the island holds gives way, laid out still, unseen; the island stays.
    await vi.waitFor(() =>
      expect(all('[data-git-graph-island] [data-git-middle] > [data-steady-late]')).toHaveLength(1),
    );
    expect([one('[data-git-middle]').classList.contains('give-way'), all('[data-git-row]').length]).toEqual([
      true,
      rows,
    ]);
    await slow.open();
    await vi.waitFor(() => expect(one('[data-git-tab] [data-steady]').dataset.steady).toBe('ready'));
    expect([one('[data-git-middle]').classList.contains('give-way'), late()]).toEqual([false, 0]);
    expect(Number(one('[data-git-graph]').dataset.gitCommits)).toBe(git.repo(other.id)?.graph.commits.length);
  });

  it('in the Changes panel keeps the one that shows for a moment, then a spinner, until the other is read', async () => {
    const { other } = await several();
    show(ChangesPanel, { context: { projectId: ATLAS, chat: null, checkout: null } });
    await vi.waitFor(() => expect(all('[data-git-pane="panel"] [data-file-row]').length).toBeGreaterThan(0));
    const before = all('[data-git-pane="panel"] [data-file-row]').map((r) => r.dataset.fileRow);
    const slow = gate('gitRepo');
    git.pick(ATLAS, other.id);
    await settle();
    expect(slow.waiting).toBeGreaterThan(0);
    expect(loaders()).toBe(0);
    // Past the moment its changes give way to a spinner in their place.
    await vi.waitFor(() => expect(late()).toBe(1));
    expect(all('[data-git-pane="panel"] [data-file-row]')).toHaveLength(0);
    await slow.open();
    await vi.waitFor(() => expect(git.repo(other.id)?.detail).not.toBeNull());
    await settle();
    expect(all('[data-git-pane="panel"] [data-file-row]').map((r) => r.dataset.fileRow)).not.toEqual(before);
  });
});
