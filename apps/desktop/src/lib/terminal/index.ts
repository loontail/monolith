// The terminal panel's instance (W3-15), wired to the shell port, the open chat's folder
// and the default-shell setting. The sign-in console uses ./controller.ts directly.

import { layout, settings, ui } from '$lib/stores';
import { chatFolder } from './folder';
import { ShellPanelStore } from './panel.svelte';
import { shellPort } from './shells';

export { shellPort } from './shells';

export const shellPanel = new ShellPanelStore({
  port: shellPort,
  folder: chatFolder,
  preferred: () => settings.defaultShell,
  shown: () => layout.terminalOpen,
  show: () => layout.setTerminal(true),
  typing: () => ui.terminalFocused,
});
