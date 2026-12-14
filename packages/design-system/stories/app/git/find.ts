// What the stories of Find stand on: the atlas's Git tab with Find open and its conditions set as
// its chips and words set them, and the plays that do what only the user's keys do in its field.

import type { RepoState } from '$lib/git/repo.svelte';
import { atlas, follow, until } from './atlas';

/** A story's `setup`: Find open over the atlas, `then` setting what it filters by, its answer in. */
export const finding =
  (then: (repo: RepoState) => void = () => {}) =>
  async () => {
    const repo = await atlas('tab');
    repo.find.open(false);
    then(repo);
    await follow(repo);
    return { repo };
  };

/** Kim's commits, as the Author chip's pick sets them. */
export function byKim(repo: RepoState): void {
  const kim = repo.graph.commits.find((c) => c.author.name === 'Kim')?.author;
  if (kim) repo.find.byAuthor(kim.name, kim.email);
}

/** A branch alone (Solo), as the Branch chip's pick sets it. */
export function soloHunks(repo: RepoState): void {
  repo.focus = { mode: 'solo', names: ['local task/git-hunks'] };
}

/** Find's field, once it is there. */
async function field(): Promise<HTMLInputElement | null> {
  await until(() => document.querySelector('[data-find-text]') !== null, 3000);
  return document.querySelector<HTMLInputElement>('[data-find-text]');
}

/** Waits `ms`, for what the keys opened to come in. */
const settle = (ms = 400) => new Promise((done) => setTimeout(done, ms));

/** A story's `play`: the focus in Find's field, as a click there puts it (the list under it opens). */
export const focusField = async (): Promise<void> => {
  (await field())?.focus();
  await settle();
};

/**
 * A story's `play`: `text` typed into Find's field, the caret at its end, as the keys type it: a
 * filter's word (`author:`) opens its list at the caret.
 */
export const typeIn = (text: string) => async (): Promise<void> => {
  const input = await field();
  if (!input) return;
  input.focus();
  input.value = text;
  input.setSelectionRange(text.length, text.length);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new KeyboardEvent('keyup', { key: 'End', bubbles: true }));
  await settle();
};

/** A story's `play`: a click on a chip of Find (`author`, `date`, `branch`): its menu opens. */
export const openChip = (id: string) => async (): Promise<void> => {
  await until(() => document.querySelector(`[data-find-chip="${id}"]`) !== null, 3000);
  document.querySelector<HTMLElement>(`[data-find-chip="${id}"]`)?.click();
  await settle();
};
