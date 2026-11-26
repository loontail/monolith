// Whether git has a change of a file to show, for what opens a file from the chat (a turn's
// "Changed files", an edit card's Diff): without one the file opens in Edit instead.

import { gitApi, type FileDiff, type GitResult } from '$lib/git/api';
import type { RootInfo } from '$lib/ipc/bindings';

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
