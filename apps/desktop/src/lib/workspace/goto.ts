// Where finding a file and the Search view work: the chat's worktree when the chat runs in one, else
// the project's own folder.

import type { RootInfo } from '$lib/ipc/bindings';

/** The folder to search: `chosen` (by path), else the chat's worktree, else the project. */
export function defaultRoot(
  roots: readonly RootInfo[],
  chatWorktree: string | null | undefined,
  chosen: string | null = null,
): RootInfo | null {
  const folders = roots.filter((r) => !r.isFile);
  const byPath = (p: string | null | undefined) =>
    p ? folders.find((r) => r.path.toLowerCase() === p.toLowerCase()) : undefined;
  return (
    byPath(chosen) ?? byPath(chatWorktree) ?? folders.find((r) => r.kind === 'project') ?? folders[0] ?? null
  );
}
