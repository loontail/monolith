// The app's Git state: the projects' repositories, the operations in them, and the dialogs they ask for.
// Nothing else of this folder's stores is made elsewhere.

import { layout, sessions, ui, worktrees } from '$lib/stores';
import { gitApi, type WorktreeRef } from './api';
import { GitDialogs } from './dialogs.svelte';
import { errorOf } from './errors';
import { GitOps } from './ops.svelte';
import { GitProjects } from './projects.svelte';
import { removeListed } from './removal';
import { followSearch } from './search.svelte';
import { GitStorage } from './storage';
import { gitUi } from './ui.svelte';

const storage = new GitStorage();
gitUi.split = storage.split();
gitUi.filesTree = storage.tree();
gitUi.findAt = storage.findAt();

/** Where the Find window stands from now on; null: its own place. */
export function setFindAt(at: { x: number; y: number } | null): void {
  gitUi.findAt = at;
  storage.setFindAt(at);
}

/** List or Tree, for the files of every commit from now on. */
export function setFilesTree(on: boolean): void {
  gitUi.filesTree = on;
  storage.setTree(on);
}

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
  askPublish: (repo) => gitDialogs.open({ kind: 'addRemote', repo, publish: true }),
  askWorktree: ({ projectId, repoId, start, oncreated, forChat }) =>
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
      // New chat with the new worktree chosen in its project menu; nothing is sent.
      chat: forChat
        ? undefined
        : (made) => {
            sessions.home.pickWorktree(projectId, made.id);
            ui.newChat(projectId);
          },
    }),
  askRemoval: (target) => void worktrees.openRemoval(target),
  rootOf: async (target) => (await import('$lib/workspace/roots')).rootOf(target),
});

// A worktree Monolith made went: the project's checkouts and their names are read again.
worktrees.onRemoved((made) => {
  void git.rescan(made.projectId);
  for (const view of git.project(made.projectId).repos) git.repo(view.id)?.changed(['refs']);
});

// Worktrees Monolith did not make are Git's to check and to remove.
worktrees.listed = {
  async check(repoId, path) {
    try {
      return await gitApi.gitWorktreeCheck(repoId, path);
    } catch (e) {
      return { status: 'error', error: errorOf(e) };
    }
  },
  async remove(repoId, path, confirmed, shown) {
    const repo = git.repo(repoId);
    if (!repo) return { status: 'error', error: { kind: 'notFound', code: 'gone', message: path } };
    return removeListed(repo, path, confirmed, shown);
  },
};

if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => git.focused());
  // Search lists the commands that apply to the project in view: it needs that project read.
  followSearch(git, () => (ui.search.open ? layout.projectId : null));
  // What was typed in the last moments is written before the page goes.
  window.addEventListener('pagehide', () => storage.flush());
}
