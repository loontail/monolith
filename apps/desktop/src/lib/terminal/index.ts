// The terminal panel's instance (W3-15), wired to the shell port, the open chat's folder
// and the default-shell setting, and the setups of new worktrees. The sign-in console uses
// ./controller.ts directly.

import { i18n } from '$lib/i18n/index.svelte';
import { app, layout, settings, ui, worktrees } from '$lib/stores';
import { chatFolder } from './folder';
import { ShellPanelStore } from './panel.svelte';
import { openSetup } from './setup';
import { shellPort } from './shells';

export const shellPanel = new ShellPanelStore({
  port: shellPort,
  folder: chatFolder,
  preferred: () => settings.defaultShell,
  shown: () => layout.terminalOpen,
  show: () => layout.setTerminal(true),
  typing: () => ui.terminalFocused,
});

// A new worktree's setup opens here once its first chat started (git-profiles.md 6.16).
worktrees.onSetup((worktreeId, projectId) => {
  const project = app.project(projectId)?.name ?? projectId;
  void openSetup(shellPanel, shellPort, worktreeId, i18n.t('shell.terminal.setup', { project }));
});
