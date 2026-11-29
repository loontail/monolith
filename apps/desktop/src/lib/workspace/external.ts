// What a root's file can be handed to outside Monolith: Show in Explorer (`fs_reveal`), on the user's
// click only, and its path to the clipboard. Monolith opens files itself; no other editor or app is
// offered.

import type { RootInfo } from '$lib/ipc/bindings';
import { i18n } from '$lib/i18n/index.svelte';
import { notices } from '$lib/stores';
import { workspace } from './index';

/** Shows `path` of `root` in Explorer, selected in its folder: the user's click. A failure is an error notice. */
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
