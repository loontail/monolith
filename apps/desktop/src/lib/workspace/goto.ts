// Where quick open and the Search view work, and how they open a result (W4-05). The folder
// is the one Files starts on: the chat's worktree when the chat runs in one, else the
// project's own folder. A result opens as a file tab at its line, through the layout store,
// like a path link; nothing is written to a chat (C4).

import { tick } from 'svelte';
import type { RootInfo } from '$lib/ipc/bindings';
import { targetId, type TabTarget } from '$lib/layout/tabs';
import { layout } from '$lib/stores';
import { openTarget } from './open';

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

/**
 * Opens `target` at `line` (a kept tab when `keep`). A tab already at that line is moved off
 * it first, so the editor scrolls there again after the user scrolled away.
 */
export async function openAt(target: TabTarget, line: number | null, keep: boolean): Promise<void> {
  const id = targetId('file', target);
  const open = layout.set.tabs.find((t) => t.id === id);
  if (line && open?.line === line) {
    layout.activate(id);
    layout.patch(id, { line: null });
    await tick();
  }
  openTarget(target, null, { keep, line });
}
