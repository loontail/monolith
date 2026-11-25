// A new worktree's setup in the terminal panel (docs/design/redesign/shell.md 2.8, git-profiles.md
// 6.16): one tab "Setup, <project>", whose default shell the core starts in the worktree's chat folder
// with the project's command as its argument. The panel opens without taking the focus; the chat does
// not wait for it. The command never passes through here, and nothing is typed into the shell.
//
// Restart of the tab starts the shell again in the same folder without the command, which ran once.

import type { Result } from '$lib/runtime/types';
import type { ShellPanelStore } from './panel.svelte';
import type { ShellHandle, ShellInfo, ShellPort, TerminalSize } from './shells';

/** Opens the setup's tab; `label` is "Setup, <project>". */
export function openSetup(
  panel: ShellPanelStore,
  port: () => ShellPort,
  worktreeId: string,
  label: string,
): Promise<void> {
  /** What the setup's shell was, once it started. */
  let ran: ShellInfo | null = null;
  const start = async (size: TerminalSize): Promise<Result<ShellHandle>> => {
    if (ran) return port().open(ran.kind, ran.cwd, size);
    const result = await port().openSetup(worktreeId, size);
    if (result.status === 'ok') ran = result.data.info;
    return result;
  };
  return panel.openStarted(label, start);
}
