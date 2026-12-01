// The folder a new terminal starts in: on the open chat's tab its working folder (its
// worktree's for a worktree chat), else the folder of the project in view; null starts in the
// user's home folder.
//
// This is the terminal panel's only look at chat state, and it reads one thing: a folder.
// Nothing here can reach a chat's process, and no chat can reach a shell.

import { currentOs } from '$lib/platform';
import { app, layout, sessions, worktrees } from '$lib/stores';

/** A worktree's subfolder (stored with backslashes) below its folder, in the system's spelling. */
export function joinSubdir(path: string, subdir: string): string {
  return currentOs() === 'windows' ? `${path}\\${subdir}` : `${path}/${subdir.replaceAll('\\', '/')}`;
}

export function chatFolder(): string | null {
  const id = layout.chatOnScreen;
  const chat = id ? app.chat(id) : undefined;
  if (chat) {
    const reported = sessions.get(chat.session.id)?.init?.cwd;
    if (reported) return reported;
    const worktree = worktrees.get(chat.session.worktreeId);
    if (worktree) return worktree.subdir ? joinSubdir(worktree.path, worktree.subdir) : worktree.path;
  }
  const project = layout.projectId;
  return project ? (app.project(project)?.path ?? null) : null;
}
