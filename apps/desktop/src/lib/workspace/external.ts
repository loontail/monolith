// "Open with" for a root's file (W3-06b; W3-06a's `open_external`): VS Code, Cursor or Zed
// through their URL handlers, Explorer, the user's FreeCAD (CAD files), or the default app,
// each on the user's click only.
// The core refuses executables and scripts for the default app; the user is told why and
// offered Explorer. Copying a path is the clipboard, nothing else.

import type { ExternalTarget, RootInfo } from '$lib/ipc/bindings';
import { i18n } from '$lib/i18n/index.svelte';
import { notices } from '$lib/stores';
import { workspace } from './index';

const APP: Record<ExternalTarget, string> = {
  vscode: 'VS Code',
  cursor: 'Cursor',
  zed: 'Zed',
  explorer: 'Explorer',
  default: '',
  freecad: 'FreeCAD',
};

let found: Promise<readonly ExternalTarget[]> | null = null;

/** The editors this computer has, asked for once; none when they cannot be looked for. */
export function installedApps(): Promise<readonly ExternalTarget[]> {
  found ??= workspace
    .externalApps()
    .then((r) => {
      if (r.status === 'ok') return r.data.filter((app) => app.installed).map((app) => app.target);
      found = null;
      return [];
    })
    .catch(() => {
      found = null;
      return [];
    });
  return found;
}

/** Opens `path` of `root` in `target`: the user's click. Failures become a notice. */
export async function openWith(
  root: Pick<RootInfo, 'id'>,
  path: string,
  target: ExternalTarget,
  line: number | null = null,
): Promise<boolean> {
  const t = i18n.t;
  try {
    const r = await workspace.openExternal(root.id, path, target, line, null);
    if (r.status === 'ok') return true;
    const code = r.error.code ?? '';
    notices.push(
      'info',
      code === 'executable'
        ? t('paths.open.executable')
        : code === 'notInstalled'
          ? t('paths.open.notInstalled', { app: APP[target] })
          : code === 'folder'
            ? t('paths.open.folder')
            : t('paths.open.failed'),
    );
  } catch {
    notices.push('info', t('paths.open.failed'));
  }
  return false;
}

/** Puts `text` on the clipboard (the user's click); a notice when it is refused. */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notices.push('info', i18n.t('paths.copied'));
  } catch {
    notices.push('info', i18n.t('paths.copyFailed'));
  }
}
