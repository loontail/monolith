// The repository of a file's tab: found for its Diff and Blame, also in a folder
// outside the project's, watched with the project while the tab shows, and read again when the file
// changed on disk. What was found for a file lately is known at once to a view of it that comes
// again (its Blame shows its lines without waiting), and made sure of meanwhile.

import { untrack } from 'svelte';
import type { TabTarget } from '$lib/layout/strip';
import type { Located } from './projects.svelte';
import { git } from './index';

/** Files whose repository is kept. */
export const KEPT_FOUND = 64;

/** The repositories found lately, by the file, the oldest first. Bookkeeping, never rendered. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const found = new Map<string, Located>();
const keyOf = (t: TabTarget) => `${t.scope.kind}:${t.scope.id}\u0000${t.base}\u0000${t.path}`;

/** The repository found for the file lately; null: none was. */
export function foundOf(target: TabTarget | null): Located | null {
  return target ? (found.get(keyOf(target)) ?? null) : null;
}

/** What was found for the file: a repository is kept, anything else forgets the file. */
export function keepFound(target: TabTarget, located: Located): void {
  const key = keyOf(target);
  found.delete(key);
  if (located.kind !== 'found') return;
  found.set(key, located);
  for (const old of found.keys()) {
    if (found.size <= KEPT_FOUND) break;
    found.delete(old);
  }
}

export interface LocatedInput {
  target: TabTarget | null;
  projectId: string | null;
  /** A hidden tab reads nothing. */
  visible: boolean;
  /** Counts up when the file changed on disk. */
  touched: number;
}

export class LocatedFile {
  located = $state.raw<Located | null>(null);
  readonly #input: () => LocatedInput;
  #turn = 0;

  /** In a component's setup: it follows `input`. */
  constructor(input: () => LocatedInput) {
    this.#input = input;
    this.located = untrack(() => foundOf(input().target));
    $effect(() => {
      const { projectId, visible } = this.#input();
      if (visible && projectId) return git.attach(projectId);
    });
    $effect(() => {
      const { target } = this.#input();
      untrack(() => void this.find(target));
    });
    $effect(() => {
      // The file was written: its checkout's state, and with it the view, is read again.
      void this.#input().touched;
      const found = untrack(() => this.located);
      if (found?.kind === 'found') untrack(() => found.repo.missed());
    });
    $effect(() => () => void this.#turn++);
  }

  async find(target: TabTarget | null = this.#input().target): Promise<void> {
    const mine = ++this.#turn;
    if (!target) {
      this.located = { kind: 'gone' };
      return;
    }
    const located = await git.locate(target);
    keepFound(target, located);
    if (mine === this.#turn) this.located = located;
  }
}
