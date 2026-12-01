// How the panel names a shell and a tab.

import type { MessageKey } from '$lib/i18n/index.svelte';
import { pathKey } from '$lib/layout/strip';
import { plainTitle } from '$lib/layout/title';
import type { ShellTab } from './panel.svelte';
import type { ShellKind } from './shells';

/**
 * In the panel a PowerShell is a PowerShell, whichever runs (Settings keeps the two apart); zsh,
 * bash and fish are macOS's.
 */
export const TAB_NAMES: Readonly<Record<ShellKind, MessageKey>> = {
  pwsh: 'shell.terminal.powershell',
  windowsPowerShell: 'shell.terminal.powershell',
  cmd: 'shell.terminal.cmd',
  gitBash: 'shell.terminal.gitBash',
  wsl: 'shell.terminal.wsl',
  zsh: 'shell.terminal.zsh',
  bash: 'shell.terminal.bash',
  fish: 'shell.terminal.fish',
};

export function tabShellKey(kind: ShellKind | null): MessageKey {
  return kind ? TAB_NAMES[kind] : 'shell.terminal.unknown';
}

/** The longest title of a program in a tab. */
const MAX_PROGRAM = 40;

/**
 * The titles a shell gives itself while it waits for a command, which say only where it is: Git
 * Bash's `MINGW64:/c/src/app` (`$MSYSTEM:$PWD`), bash's `user@host: ~/src` (Debian and Ubuntu;
 * `user@host:~/src` elsewhere and oh-my-zsh's, a chroot's name in brackets before it), and the
 * folder alone (fish's `~/s/app`) or a program's own path (`/usr/local/bin/pwsh`) on macOS.
 */
const PROMPT_TITLES = [
  /^(?:MSYS|MINGW(?:32|64)|UCRT64|CLANG(?:32|64|ARM64)):\//u,
  /^(?:\([^)]*\))?[^\s@:()]+@[^\s@:]+: ?[~/]/u,
  /^(?:~(?:\/|$)|\/)/u,
];

/**
 * A program's title worth showing in a tab: not the shell's own executable path (what PowerShell and
 * cmd set at start; cmd keeps it in front of what it runs) nor the title of its prompt, 40
 * characters at most; null shows the shell's name.
 */
export function shownTitle(title: string): string | null {
  const clean = plainTitle(title).replace(/^[a-z]:\\[^<>"|?*]*?\.exe - /iu, '');
  if (clean === '' || /\.exe$/iu.test(clean)) return null;
  if (PROMPT_TITLES.some((prompt) => prompt.test(clean))) return null;
  const characters = [...clean];
  return characters.length > MAX_PROGRAM ? `${characters.slice(0, MAX_PROGRAM - 1).join('')}…` : clean;
}

/** A project, as far as a folder's name needs it. */
export interface NamedFolder {
  readonly name: string;
  readonly path: string;
}

/** A folder's parts, for comparing. */
const parts = (path: string): string[] => pathKey(path).split(/[\\/]/u).filter(Boolean);

/**
 * What a folder is called: the project whose folder holds it (the innermost one), else its own name.
 */
export function placeName(folder: string, projects: readonly NamedFolder[]): string {
  const own = parts(folder);
  let found: { name: string; depth: number } | null = null;
  for (const project of projects) {
    const root = parts(project.path);
    const inside = root.length > 0 && root.every((part, i) => part === own[i]);
    if (inside && root.length > (found?.depth ?? 0)) found = { name: project.name, depth: root.length };
  }
  return plainTitle(found?.name ?? folder.split(/[\\/]/u).findLast(Boolean) ?? folder);
}

/**
 * A tab's name: its own, else what runs in it (the program's title, the shell's name) and where: the
 * folder it started in, until the core says so the one it was asked to start in.
 */
export function tabName(
  tab: Pick<ShellTab, 'label' | 'title' | 'kind' | 'asked' | 'cwd'>,
  nameOf: (kind: ShellKind | null) => string,
  projects: readonly NamedFolder[],
): string {
  if (tab.label !== null) return plainTitle(tab.label);
  const what = shownTitle(tab.title) ?? nameOf(tab.kind);
  const folder = tab.cwd ?? tab.asked;
  return folder === null ? what : `${what}, ${placeName(folder, projects)}`;
}
