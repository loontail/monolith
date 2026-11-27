// The repository of a file's tab (files-editor.md 2.9): found for its Diff and Blame, also in a folder
// outside the project's, watched with the project while the tab shows, and read again when the file
// changed on disk.

import { untrack } from 'svelte';
import type { TabTarget } from '$lib/layout/strip';
import type { Located } from './projects.svelte';
import { git } from './index';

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
    const found = await git.locate(target);
    if (mine === this.#turn) this.located = found;
  }
}
