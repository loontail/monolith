// An account's own folder in the system's file manager, on the user's click: nothing of it is read
// here, and the files the CLI keeps to itself are the user's to look at, not the app's.

import { i18n } from '$lib/i18n/index.svelte';
import { api } from '$lib/ipc/client';
import type { ProfileId } from '$lib/runtime/types';
import { notices } from '$lib/stores';
import { ask } from '../settings/calls';

/** Opens it; why it did not, or null. */
export async function openFolder(id: ProfileId): Promise<string | null> {
  const opened = await ask(() => api.profileOpenFolder(id));
  return opened.ok ? null : opened.reason;
}

/** From a menu, which has no row to say why it did not open: a notice says it. */
export async function openAccountFolder(id: ProfileId): Promise<void> {
  const reason = await openFolder(id);
  if (reason !== null) notices.push('error', i18n.t('account.folderFailed', { reason }));
}
