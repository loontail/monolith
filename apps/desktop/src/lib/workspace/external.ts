// What a root's file can be handed to outside Monolith: Show in Explorer (`fs_reveal`; Finder or the
// file manager elsewhere), on the user's click only, and its path to the clipboard. Monolith opens
// files itself; no other editor or app is offered.

import type { RootInfo } from '$lib/ipc/bindings';
import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
import { app, notices } from '$lib/stores';
import { workspace } from './index';

/** The system's file manager, which `reveal` opens. */
export type FileManager = 'explorer' | 'finder' | 'other';

/**
 * The file manager of the system the app runs on, from the target the core was built for
 * (`AppInfo.build.target`, e.g. "x86_64-pc-windows-msvc"); `other` while it is not known.
 */
export function fileManagerOf(target: string | null | undefined): FileManager {
  const parts = (target ?? '').toLowerCase().split('-');
  if (parts.includes('windows')) return 'explorer';
  if (parts.includes('darwin')) return 'finder';
  return 'other';
}

const REVEAL: Readonly<Record<FileManager, MessageKey>> = {
  explorer: 'paths.reveal.explorer',
  finder: 'paths.reveal.finder',
  other: 'paths.reveal.other',
};

/** What `reveal` is called here: Show in Explorer, Show in Finder or Show in file manager. */
export function revealLabel(): string {
  return i18n.t(REVEAL[fileManagerOf(app.info?.build.target)]);
}

/** Shows `path` of `root` in the file manager, selected in its folder: the user's click. A failure is an error notice. */
export async function reveal(root: Pick<RootInfo, 'id'>, path: string): Promise<boolean> {
  try {
    const r = await workspace.fsReveal(root.id, path);
    if (r.status === 'ok') return true;
  } catch {
    // Said below, as a refusal is.
  }
  notices.push('error', i18n.t('paths.reveal.failed'));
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
