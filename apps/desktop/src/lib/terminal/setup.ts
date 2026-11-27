// A new worktree's setup in the terminal panel (docs/design/redesign/shell.md 2.8, git-profiles.md
// 6.16): one tab "Setup, <project>", whose default shell the core starts in the worktree's chat folder
// with the project's command as its argument (`shell_open_setup`). The panel opens without taking the
// focus; the chat does not wait for it. The command never passes through here, and nothing is typed
// into the shell.
//
// Restart of the tab starts the shell again where the setup ran, without the command, which ran once
// (`shell_open`); a setup that did not start is asked for again.

import { commands } from '$lib/ipc/bindings';
import type { ShellPanelStore, StartCommand } from './panel.svelte';
import type { ShellInfo } from './shells';

/** The core's calls of a setup's tab. */
export interface SetupCalls {
  /** -> `shell_open_setup`: the worktree's setup, once. */
  setup(worktreeId: string, ...start: Parameters<StartCommand>): ReturnType<StartCommand>;
  /** -> `shell_open`: the shell the setup ran in, again, where it ran. */
  again(shell: ShellInfo, ...start: Parameters<StartCommand>): ReturnType<StartCommand>;
}

export const coreSetupCalls: SetupCalls = {
  setup: (worktreeId, size, output, events) =>
    commands.shellOpenSetup(worktreeId, size.cols, size.rows, output, events),
  again: (shell, size, output, events) =>
    commands.shellOpen(shell.kind, shell.cwd, size.cols, size.rows, output, events),
};

/** Opens the setup's tab; `label` is "Setup, <project>". */
export function openSetup(
  panel: ShellPanelStore,
  worktreeId: string,
  label: string,
  calls: SetupCalls = coreSetupCalls,
): Promise<void> {
  /** What the setup's shell was, once it started. */
  let ran: ShellInfo | null = null;
  const command: StartCommand = async (size, output, events) => {
    if (ran) return calls.again(ran, size, output, events);
    const result = await calls.setup(worktreeId, size, output, events);
    if (result.status === 'ok') ran = result.data;
    return result;
  };
  return panel.openStarted(label, command);
}
