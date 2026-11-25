// The folder of the logs, on the user's click.

import { i18n } from '$lib/i18n/index.svelte';
import { api, type IpcError } from '$lib/ipc/client';
import { notices } from '$lib/stores';

type Reply<T> = { status: 'ok'; data: T } | { status: 'error'; error: Pick<IpcError, 'message'> };

/** A call of the core: what it gave, or the reason it did not. */
export async function ask<T>(
  call: () => Promise<Reply<T>>,
): Promise<{ ok: true; data: T } | { ok: false; reason: string }> {
  try {
    const result = await call();
    return result.status === 'ok'
      ? { ok: true, data: result.data }
      : { ok: false, reason: result.error.message };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/** Where a click has no row of its own to say what went wrong. */
export async function openLogs(): Promise<void> {
  const opened = await ask(() => api.openLogsFolder());
  if (!opened.ok) notices.push('error', i18n.t('settings.state.logsFailed', { reason: opened.reason }));
}
