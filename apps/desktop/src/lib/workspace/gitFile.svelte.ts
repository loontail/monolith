// What git says of one open file, for the Diff and Blame of its tab until FE-3 mounts the Git area's
// views: its repository (the deepest one, also outside the project's folder), and an answer that is
// read again whenever the file, HEAD or the index changed while it is on screen. It only reads.

import { untrack } from 'svelte';
import { git } from '$lib/git';
import { gitApi, type FileDiff, type FolderState, type GitResult } from '$lib/git/api';
import type { RootInfo } from '$lib/ipc/bindings';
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
    // The checkout that holds the file is read again when HEAD or the index moved.
    $effect(() => {
      const { doc, projectId, visible } = this.#input();
      if (visible) return git.checkoutOf(projectId, doc.path)?.look('panel');
    });
    $effect(() => {
      const { doc, projectId, visible } = this.#input();
      void doc.touched;
      void git.checkoutOf(projectId, doc.path)?.detail;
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
      const r = await readAgain(
        () => this.#read(repo, path),
        () => turn !== this.#turn,
      );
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

/**
 * A read of something that stays open while its view is hidden: the core ends what it reads with the
 * last view that looks, so it is asked once more.
 */
async function readAgain<T>(read: () => Promise<GitResult<T>>, gone: () => boolean): Promise<GitResult<T>> {
  const r = await read();
  return r.status === 'error' && r.error.code === 'cancelled' && !gone() ? read() : r;
}

/**
 * Whether the file's Diff has something to show: it is in a repository and differs from the last
 * commit (one git does not track yet is all added). False where git has nothing of it to show (no
 * repository, committed since, Git missing) or cannot say: a turn's file opens in Edit then.
 */
export async function hasDiff(root: Pick<RootInfo, 'id'>, path: string): Promise<boolean> {
  try {
    const at = await gitApi.gitLocate(root.id, path);
    if (at.status !== 'ok' || at.data.kind !== 'found') return false;
    const diff = await workDiff(at.data.repo, at.data.path);
    if (diff.status !== 'ok') return false;
    const { what, hunks } = diff.data;
    return what !== 'empty' && (what !== 'text' || hunks.length > 0);
  } catch {
    return false;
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
