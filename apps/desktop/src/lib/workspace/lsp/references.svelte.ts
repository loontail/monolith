// The references of a symbol (Shift+F12; files-editor.md 2.3, 5.5): what `textDocument/references`
// answered, as places in the folder's roots, for the Files panel's References list. A newer search
// replaces an older one; one that answers late says nothing. This module stays light (no
// CodeMirror, no lsp-client): the list is in the main chunk.

import type { TabTarget } from '$lib/layout/strip';

export interface ReferenceItem {
  target: TabTarget;
  /** 1-based. */
  line: number;
  /** In UTF-16 units of the line, the end outside. */
  columns: [from: number, to: number];
  /** The line's text, where it was read (open files, and the first files of a long list). */
  text?: string;
}

export type ReferenceStatus = 'idle' | 'looking' | 'done' | 'failed';

export class ReferenceList {
  /** What was looked for: the word at the caret. */
  title = $state('');
  items = $state.raw<readonly ReferenceItem[]>([]);
  status = $state<ReferenceStatus>('idle');
  /** Why it failed: the server's words (text, never markup). */
  error = $state<string | null>(null);
  /** The same search again (the list's Try again), while there is one. */
  again = $state.raw<(() => void) | null>(null);
  #run = 0;

  /**
   * A new search began; its answer is taken only with the number this returns. `again` runs it once
   * more.
   */
  looking(title: string, again: (() => void) | null = null): number {
    this.title = title;
    this.items = [];
    this.status = 'looking';
    this.error = null;
    this.again = again;
    return ++this.#run;
  }

  show(run: number, items: readonly ReferenceItem[]): void {
    if (run !== this.#run) return;
    this.items = items;
    this.status = 'done';
  }

  failed(run: number, message: string): void {
    if (run !== this.#run) return;
    this.status = 'failed';
    this.error = message;
  }

  /** The list is closed or its project left. */
  clear(): void {
    this.#run++;
    this.title = '';
    this.items = [];
    this.status = 'idle';
    this.error = null;
    this.again = null;
  }
}

export const references = new ReferenceList();

/** Sorts by file, then by place, and drops what is there twice. */
export function referenceOrder(items: readonly ReferenceItem[]): ReferenceItem[] {
  const key = (r: ReferenceItem) => `${r.target.base.toLowerCase()}|${r.target.path.toLowerCase()}`;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a local lookup
  const seen = new Set<string>();
  return [...items]
    .sort(
      (a, b) =>
        key(a).localeCompare(key(b)) ||
        a.line - b.line ||
        a.columns[0] - b.columns[0] ||
        a.columns[1] - b.columns[1],
    )
    .filter((r) => {
      const id = `${key(r)}|${r.line}|${r.columns[0]}|${r.columns[1]}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
}
