// The app's Git state: the projects' repositories, the operations in them, and the dialogs they ask for.
// Nothing else of this folder's stores is made elsewhere.

import { api } from '$lib/ipc/client';
import { worktrees } from '$lib/stores';
import { gitApi, type RemovalCheck, type WorktreeRef } from './api';
import { GitDialogs } from './dialogs.svelte';
import { errorOf, failureOf } from './errors';
import { GitOps } from './ops.svelte';
import { GitProjects } from './projects.svelte';
import { GitStorage } from './storage';
import { gitUi } from './ui.svelte';

const storage = new GitStorage();
gitUi.split = storage.split();

/** Unified or Split, for every diff of the Git tab from now on. */
export function setSplit(on: boolean): void {
  gitUi.split = on;
  storage.setSplit(on);
}

export const gitOps = new GitOps();
export const gitDialogs = new GitDialogs();
export const git = new GitProjects({
  ops: gitOps,
  storage,
  askWorktree: ({ projectId, repoId, start, oncreated }) =>
    void worktrees.askCreate({
      projectId,
      repoId: repoId ?? null,
      start: start ?? null,
      oncreated: async (made) => {
        void git.rescan(projectId);
        const repo = repoId ? git.repo(repoId) : undefined;
        await repo?.needRefs();
        const listed = repo?.refs?.worktrees.find((w) => w.worktreeId === made.id);
        const ref: WorktreeRef = listed ?? {
          path: made.path,
          name: made.path.split(/[\\/]/u).findLast(Boolean) ?? made.path,
          branch: made.branch,
          oid: null,
          main: false,
          shown: false,
          locked: false,
          missing: false,
          origin: 'monolith',
          repo: null,
          worktreeId: made.id,
          chats: [],
        };
        oncreated?.(ref);
      },
    }),
  askRemoval: (target) => void worktrees.openRemoval(target),
  // "Pull origin/main, rebase": what Settings says, read as a view comes.
  onattach: () => void readPull(),
  rootOf: async (target) => (await import('$lib/workspace/roots')).rootOf(target),
});

async function readPull(): Promise<void> {
  try {
    const r = await api.settingsGet('git.pull');
    if (r.status === 'ok') gitUi.pull = r.data === 'merge' ? 'merge' : 'rebase';
  } catch {
    // No core: the tooltip says less.
  }
}

// Worktrees Monolith did not make are Git's to check and to remove.
worktrees.listed = {
  async check(repoId, path) {
    try {
      return await gitApi.gitWorktreeCheck(repoId, path);
    } catch (e) {
      return { status: 'error', error: errorOf(e) };
    }
  },
  async remove(repoId, path, confirmed) {
    const repo = git.repo(repoId);
    if (!repo) return { status: 'error', error: { kind: 'notFound', code: 'gone', message: path } };
    const fresh: RemovalCheck[] = [];
    const result = await repo.act({ op: 'worktreeRemove', path, confirmed: [...confirmed] }, (need) => {
      if (need.kind !== 'worktreeChecks') return null;
      fresh.push(need);
      return 'dismiss';
    });
    if (fresh[0]) return { status: 'ok', data: fresh[0] };
    if (result?.kind === 'done') return { status: 'ok', data: null };
    const failure = result?.kind === 'failed' ? result.failure : failureOf(errorOf('cancelled'));
    if (result?.kind === 'failed') repo.dismiss();
    return { status: 'error', error: { kind: 'refused', code: failure.code, message: failure.line } };
  },
};

if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => git.focused());
  // What was typed in the last moments is written before the page goes.
  window.addEventListener('pagehide', () => storage.flush());
}
