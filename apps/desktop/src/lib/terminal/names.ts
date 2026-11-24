// How the panel names a shell and a tab (W3-15).

import type { MessageKey } from '$lib/i18n/index.svelte';
import type { ShellKind } from './shells';
import type { ShellTab } from './panel.svelte';

export const SHELL_NAMES: Readonly<Record<ShellKind, MessageKey>> = {
  pwsh: 'terminal.shell.pwsh',
  windowsPowerShell: 'terminal.shell.windowsPowerShell',
  cmd: 'terminal.shell.cmd',
  gitBash: 'terminal.shell.gitBash',
  wsl: 'terminal.shell.wsl',
};

export function shellNameKey(kind: ShellKind | null): MessageKey {
  return kind ? SHELL_NAMES[kind] : 'terminal.shell.unknown';
}

/**
 * A program's title worth showing in a tab: not the shell's own executable path (what
 * PowerShell and cmd set at start), at most 40 characters; null shows the shell's name.
 */
export function shownTitle(title: string): string | null {
  // eslint-disable-next-line no-control-regex
  const clean = title.replace(/[\x00-\x1f\x7f]/gu, '').trim();
  if (clean === '' || /\.exe$/iu.test(clean)) return null;
  return clean.length > 40 ? `${clean.slice(0, 39)}…` : clean;
}

/** The tab's label: the user's name, else its active pane's title, else the shell's name. */
export function tabLabel(tab: ShellTab, nameOf: (kind: ShellKind | null) => string): string {
  if (tab.name) return tab.name;
  const pane = tab.panes.find((p) => p.id === tab.activePane) ?? tab.panes[0];
  return shownTitle(pane?.title ?? '') ?? nameOf(pane?.kind ?? null);
}
