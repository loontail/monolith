// The folder a new terminal starts in (W3-15: "the sidebar view's root"): the open chat's
// working folder (its worktree's for a worktree chat), else its project's, else the
// project the home composer is on; null starts in the user's home folder.
//
// This is the terminal panel's only look at chat state, and it reads one thing: a folder.
// Nothing here can reach a chat's process, and no chat can reach a shell.

import { app, sessions, ui, worktrees } from '$lib/stores';

export function chatFolder(): string | null {
  const chat = ui.chatId ? app.chat(ui.chatId) : undefined;
  if (chat) {
    const reported = sessions.get(chat.session.id)?.init?.cwd;
    if (reported) return reported;
    const worktree = worktrees.get(chat.session.worktreeId);
    if (worktree) return worktree.subdir ? `${worktree.path}\\${worktree.subdir}` : worktree.path;
    return app.project(chat.session.projectId)?.path ?? null;
  }
  return ui.composerProjectId ? (app.project(ui.composerProjectId)?.path ?? null) : null;
}
