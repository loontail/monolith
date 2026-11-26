// Whether a file's Diff has something to show (files-editor.md 2.9, chat.md 2.6): a file a turn changed
// opens in Diff then, against the last commit, else in Edit at the first line it changed. It only reads.

import type { RootInfo } from '$lib/ipc/bindings';
import { targetId, type TabTarget } from '$lib/layout/strip';
import { gitApi } from '../api';
import { git } from '../index';

/**
 * The file is in a repository and differs from the last commit (one git does not track yet is all added).
 * False where git has nothing of it to show (no repository, committed since, Git missing) or cannot say.
 */
export async function hasDiff(root: Pick<RootInfo, 'id'>, path: string): Promise<boolean> {
  try {
    const at = await gitApi.gitLocate(root.id, path);
    if (at.status !== 'ok' || at.data.kind !== 'found') return false;
    const diff = await gitApi.gitDiff(at.data.repo, { kind: 'work', path: at.data.path, from: null }, null);
    if (diff.status !== 'ok') return false;
    const { what, hunks } = diff.data;
    return what !== 'empty' && (what !== 'text' || hunks.length > 0);
  } catch {
    return false;
  }
}

/** The file's tab shows its Diff against the last commit, whichever side a row of the Changes panel asked for. */
export function againstHead(target: TabTarget): void {
  git.setDiffSource(targetId('file', target), null);
}
