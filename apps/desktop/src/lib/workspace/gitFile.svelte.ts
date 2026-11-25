// What git says of one open file, for the Diff and Blame of its tab until FE-3 mounts the Git area's
// views: its repository (the deepest one, also outside the project's folder), and an answer that is
// read again whenever the file, HEAD or the index changed while it is on screen. It only reads.

import { untrack } from 'svelte';
import { git } from '$lib/git';
import { gitApi, type FileDiff, type FolderState, type GitResult } from '$lib/git/api';
import { files } from './files';
import type { FileDoc } from './store.svelte';

export type GitFileView<T> =
  | { kind: 'reading' }
  /** The folder has no repository to read it from. */
  | { kind: 'folder'; folder: FolderState }
  /** The file's root is gone. */
  | { kind: 'gone' }
  | { kind: 'failed'; code: string | null; message: string }
  | { kind: 'ok'; data: T };

export interface GitFileInput {
  doc: FileDoc;
  projectId: string | null;
  /** A hidden tab reads nothing. */
  visible: boolean;
}

export class GitFile<T> {
  view = $state.raw<GitFileView<T>>({ kind: 'reading' });
  readonly #read: (repo: string, path: string) => Promise<GitResult<T>>;
  readonly #input: () => GitFileInput;
  #turn = 0;

  /** In a component's setup: it follows `input`. */
  constructor(input: () => GitFileInput, read: (repo: string, path: string) => Promise<GitResult<T>>) {
    this.#input = input;
    this.#read = read;
    $effect(() => {
      const { projectId, visible } = this.#input();
      if (visible && projectId) return git.attach(projectId);
    });
    $effect(() => {
      const { doc, projectId, visible } = this.#input();
      void doc.touched;
      // HEAD or the index moved: the checkout's state is read again.
      if (projectId) void git.shown(projectId, 'panel')?.detail;
      if (visible) untrack(() => void this.read());
    });
    $effect(() => () => void (this.#turn += 1));
  }

  async read(): Promise<void> {
    const turn = ++this.#turn;
    const { doc } = this.#input();
    const show = (view: GitFileView<T>): void => {
      if (turn === this.#turn) this.view = view;
    };
    try {
      const root = await files.place(doc);
      if (!root) return show({ kind: 'gone' });
      const at = await gitApi.gitLocate(root.id, doc.target.path);
      if (at.status === 'error')
        return show({ kind: 'failed', code: at.error.code ?? null, message: at.error.message });
      if (at.data.kind === 'state') return show({ kind: 'folder', folder: at.data.folder });
      const { repo, path } = at.data;
      // A read the core ended for a view that went is asked again while this one looks.
      let r = await this.#read(repo, path);
      if (r.status === 'error' && r.error.code === 'cancelled' && turn === this.#turn)
        r = await this.#read(repo, path);
      show(
        r.status === 'ok'
          ? { kind: 'ok', data: r.data }
          : { kind: 'failed', code: r.error.code ?? null, message: r.error.message },
      );
    } catch (e) {
      show({ kind: 'failed', code: null, message: e instanceof Error ? e.message : String(e) });
    }
  }
}

/** A file against the last commit; one that git does not track yet is all added. */
export async function workDiff(repo: string, path: string): Promise<GitResult<FileDiff>> {
  const diff = await gitApi.gitDiff(repo, { kind: 'work', path }, null);
  if (diff.status === 'error' || diff.data.what !== 'empty') return diff;
  const detail = await gitApi.gitRepo(repo, 'files');
  const fresh =
    detail.status === 'ok' &&
    detail.data.files.some((f) =>
      f.untracked && f.folder
        ? path.startsWith(`${f.path.replace(/\/$/u, '')}/`)
        : f.untracked && f.path === path,
    );
  return fresh ? gitApi.gitDiff(repo, { kind: 'untracked', path }, null) : diff;
}
