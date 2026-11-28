// "Open with" for a root's file (`open_external`): VS Code, Cursor or Zed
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

/** The core's answers by extension (its rule looks at nothing else); a name without one is asked once. */
const allowed = new Map<string, Promise<boolean>>();

/**
 * Whether "Open in the default app" can work for `name`: the core refuses programs and scripts (its
 * block list and the system's own list of dangerous types). False while that cannot be asked.
 */
export function defaultAppAllows(name: string): Promise<boolean> {
  // As the core reads a name: `a.ps1.` and `a.ps1 ` are `a.ps1`.
  const lower = name.toLowerCase().replace(/[. ]+$/u, '');
  const dot = lower.lastIndexOf('.');
  const key = dot < 0 ? '' : lower.slice(dot + 1);
  let known = allowed.get(key);
  if (!known) {
    known = workspace
      .defaultAppAllowed([name])
      .then((r) => {
        if (r.status === 'ok') return r.data[0] === true;
        allowed.delete(key);
        return false;
      })
      .catch(() => {
        allowed.delete(key);
        return false;
      });
    allowed.set(key, known);
  }
  return known;
}

/** Opens `path` of `root` in `target`: the user's click. Failures become an error notice. */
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
      'error',
      code === 'executable'
        ? t('paths.open.executable')
        : code === 'notInstalled'
          ? t('paths.open.notInstalled', { app: APP[target] })
          : code === 'folder'
            ? t('paths.open.folder')
            : t('paths.open.failed'),
    );
  } catch {
    notices.push('error', t('paths.open.failed'));
  }
  return false;
}

/**
 * Puts `text` on the clipboard (the user's click) for a menu row, which closes with the click: a
 * notice says it was copied, or that the clipboard refused. A button that copies is a `CopyButton`.
 */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notices.push('info', i18n.t('paths.copied'));
  } catch {
    notices.push('error', i18n.t('ui.clipboardFailed'));
  }
}
