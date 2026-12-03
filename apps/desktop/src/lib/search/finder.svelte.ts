// Finds a file of a project for the + menu and Search: the rows
// for what is typed, from the core's index (`ws_quick_open`: protected files are never in it,
// `.gitignore` counts, frizbee ranks), and why there are none. It only reads.

import { untrack } from 'svelte';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type { QuickOpenResult, RootInfo, RootRefusal } from '$lib/ipc/bindings';
import type { ProjectId } from '$lib/ipc/client';
import { layout } from '$lib/stores';
import { workspace } from '$lib/workspace';
import { files } from '$lib/workspace/files';
import { defaultRoot } from '$lib/workspace/goto';
import { parseQuickQuery, recentFiles, type QuickQuery } from '$lib/workspace/quickOpen';
import { refusals } from '$lib/workspace/refused.svelte';
import { emptyRows, foundRows, type FileRow } from './files';

/** Answers of the index at most. */
export const FOUND_ROWS = 50;
/** While the index's first walk runs, it is asked again this often. */
const POLL_MS = 150;
/** After a key, before the index is asked. */
const TYPE_MS = 20;

const REFUSED: Readonly<Record<RootRefusal, MessageKey>> = {
  dataRoot: 'files.refused.dataRoot',
  denied: 'files.refused.denied',
  unavailable: 'files.refused.unavailable',
};

export interface FinderInput {
  /** Null: nothing to look in. */
  projectId: ProjectId | null;
  /** The folder to look in, by its path: a chat's worktree. Without it the project's own. */
  rootPath: string | null;
  text: string;
  /** Answers at most, instead of `FOUND_ROWS`. */
  limit?: number;
}

export class FileFinder {
  readonly #input: () => FinderInput;
  #roots = $state.raw<{ projectId: ProjectId; list: readonly RootInfo[] } | null>(null);
  /** The files at the top of a folder, by the folder's id: they stay while it is read again. */
  #top = $state.raw<{ root: string; names: readonly string[] } | null>(null);
  #result = $state.raw<{ text: string; answer: QuickOpenResult } | null>(null);
  /** The folder or the index could not be read. */
  #failed = $state(false);
  #again = $state(0);

  /** In a component's setup: it follows `input`. */
  constructor(input: () => FinderInput) {
    this.#input = input;
    // Not read again with every letter.
    const project = $derived(input().projectId);

    $effect(() => {
      const projectId = project;
      void this.#again;
      untrack(() => void this.#readRoots(projectId));
    });

    $effect(() => {
      const root = this.root;
      const query = this.query;
      const empty = query.kind === 'files' && query.text === '';
      untrack(() => {
        if (root && empty) void this.#readTop(root);
      });
    });

    $effect(() => {
      const root = this.root;
      const query = this.query;
      void this.#again;
      if (!root || query.kind !== 'files' || query.text === '') {
        this.#result = null;
        return;
      }
      const { text } = query;
      const limit = this.#input().limit ?? FOUND_ROWS;
      let alive = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const ask = async (): Promise<void> => {
        const answer = await workspace
          .wsQuickOpen(root.id, text, limit, false)
          .then((r) => (r.status === 'ok' ? r.data : null))
          .catch(() => null);
        if (!alive) return;
        this.#failed = answer === null;
        if (answer === null) return;
        this.#result = { text, answer };
        if (!answer.complete) timer = setTimeout(() => void ask(), POLL_MS);
      };
      timer = setTimeout(() => void ask(), TYPE_MS);
      return () => {
        alive = false;
        clearTimeout(timer);
      };
    });
  }

  async #readRoots(projectId: ProjectId | null): Promise<void> {
    this.#failed = false;
    if (projectId === null) return;
    // Ids last one run, and a folder may be back: asked each time.
    const [list] = await Promise.all([
      files.roots({ kind: 'project', id: projectId }, true),
      refusals.check(projectId),
    ]);
    if (this.#input().projectId === projectId) this.#roots = { projectId, list };
  }

  async #readTop(root: RootInfo): Promise<void> {
    const listing = await workspace.fsList(root.id, '').catch(() => null);
    if (this.root?.id !== root.id || listing?.status !== 'ok') return;
    const names = listing.data.entries.filter((e) => !e.isDir && !e.ignored).map((e) => e.name);
    this.#top = { root: root.id, names };
  }

  /** The folder's roots are known. */
  get ready(): boolean {
    return this.#roots !== null && this.#roots.projectId === this.#input().projectId;
  }

  /** The folder that is looked in; null while it is not known, or is none. */
  readonly root: RootInfo | null = $derived.by(() => {
    const { projectId, rootPath } = this.#input();
    if (!this.#roots || this.#roots.projectId !== projectId) return null;
    return defaultRoot(this.#roots.list, rootPath);
  });

  /** Why there are no files to find: the project's folder is refused or gone, or was not read. */
  get trouble(): MessageKey | null {
    if (this.ready && !this.root) return REFUSED[refusals.of(this.#input().projectId) ?? 'unavailable'];
    return this.#failed ? 'shell.plus.failed' : null;
  }

  /** What the text asks for. */
  readonly query: QuickQuery = $derived.by(() =>
    parseQuickQuery(this.#input().text, this.root?.path ?? null),
  );

  /** The answer on screen is to another text, or the index still walks the folder. */
  get looking(): boolean {
    const query = this.query;
    if (this.trouble !== null) return false;
    if (!this.root) return true;
    if (query.kind !== 'files' || query.text === '') return false;
    return this.#result === null || !this.#result.answer.complete;
  }

  readonly rows: readonly FileRow[] = $derived.by(() => {
    const { projectId } = this.#input();
    const query = this.query;
    if (projectId === null || query.kind !== 'files') return [];
    if (query.text !== '')
      return this.root && this.#result ? foundRows(this.root.path, this.#result.answer.items) : [];
    const open = layout.recent.flatMap((id) => layout.tabs.find((tab) => tab.id === id) ?? []);
    return emptyRows({
      projectId,
      open: open.filter((tab) => tab.id !== layout.active.id),
      picked: recentFiles(projectId),
      top: this.root
        ? { base: this.root.path, names: this.#top?.root === this.root.id ? this.#top.names : [] }
        : null,
    });
  });

  /** Reads the folder and the index again. */
  retry(): void {
    this.#again += 1;
  }
}
