// What the stories of App/Git stand on: the project atlas of the dev mocks (`ref`), its Git tab open
// and its checkout read as the tab reads it (its state, names and first commits), so a story can show
// any part of Git on its own. Called from a story's `setup`, once the mocks and the start are in.

import { git, gitDialogs, setFilesTree, setSplit } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { scopeOf } from '$lib/git/solo';
import { gitUi } from '$lib/git/ui.svelte';
import { layout } from '$lib/stores';

/** The project of the approved picture. */
export const ATLAS = 'atlas';

/** Waits until `ready` holds, or gives up after `ms` (the story shows what there is). */
export async function until(ready: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!ready() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
}

/** Waits for `read`, or `ms` at most: some states of the mocks are reads that never end. */
export async function settled(read: Promise<unknown>, ms = 1500): Promise<void> {
  await Promise.race([read, new Promise((r) => setTimeout(r, ms))]);
}

/**
 * The project's Git tab, the one on screen, and its checkout read: `where` says whose (the tab's, or
 * the Changes panel's beside a chat). What a story left open before is closed first: the page's
 * stores outlive a story.
 */
export async function atlas(where: 'tab' | 'panel' = 'tab', graph = true): Promise<RepoState> {
  gitDialogs.close();
  gitUi.refs = null;
  gitUi.branches = null;
  gitUi.newBranch = null;
  gitUi.onto = null;
  if (where === 'tab') layout.openGit(ATLAS);
  await git.ensure(ATLAS);
  git.attach(ATLAS);
  const repo = git.shown(ATLAS, where);
  if (!repo) throw new Error(`atlas shows no checkout in its ${where}`);
  repo.centre = null;
  repo.select({ kind: 'work' });
  // What the app keeps for the next run (the page's storage, which every story shares) starts as a
  // first run has it: no message typed, Find closed and keeping all, Unified, the files as a list.
  repo.draft = '';
  repo.amend = false;
  repo.focus = null;
  repo.find.close();
  repo.find.hide = false;
  setSplit(false);
  setFilesTree(false);
  repo.look('tab');
  // A state that never ends (the history on its way) shows as it stands after a moment.
  await settled(repo.refresh(true), 3000);
  await settled(repo.needRefs(), 3000);
  if (graph) await until(() => repo.graph.state === 'ready' || repo.graph.state === 'failed');
  return repo;
}

/**
 * Find reads the commits its conditions keep, and each author's and day's counts, as the Git tab has
 * it read them: once the conditions a story set are in. Waits for the answer, or a moment of it.
 */
export async function follow(repo: RepoState): Promise<void> {
  const refs = repo.refs;
  if (!refs) return;
  repo.find.follow(scopeOf(repo.focus, refs.tips, refs.locals, repo.graph.head));
  await until(() => !repo.find.busy && repo.find.authors.length > 0, 3000);
}

/**
 * A story's `play`: what `selector` names opens, as the keys open it (Enter on a menu's button): a
 * menu or popover a component keeps closed until its own button is pressed.
 */
export const opens =
  (selector: string, key = 'Enter') =>
  async (): Promise<void> => {
    // Anywhere on the page: a dialog stands over the story, outside it.
    await until(() => document.querySelector(selector) !== null, 3000);
    const target = document.querySelector<HTMLElement>(selector);
    target?.focus();
    target?.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }));
  };

/**
 * A story's `play`: a click on what `selector` names anywhere on the page (a dialog stands over the
 * story, outside it), once it is there. What only the user's own click may do stays undone.
 */
export const clicks = (selector: string) => async (): Promise<void> => {
  await until(() => document.querySelector(selector) !== null, 3000);
  document.querySelector<HTMLElement>(selector)?.click();
};

/** The commits of the graph, newest first: the ids a story picks from. */
export function commits(repo: RepoState): string[] {
  return repo.graph.commits.filter((c) => !c.stash).map((c) => c.id);
}

/** The first commit of the graph with more than one parent: a merge. */
export function mergeOf(repo: RepoState): string | null {
  return repo.graph.commits.find((c) => c.parents.length > 1)?.id ?? null;
}
