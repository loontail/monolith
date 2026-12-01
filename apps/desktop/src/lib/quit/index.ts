// The app's quit flow, wired to the runtime and the open files.

import { i18n } from '$lib/i18n/index.svelte';
import { runtime } from '$lib/runtime';
import { notices } from '$lib/stores';
import { files } from '$lib/workspace/files';
import { QuitStore } from './store.svelte';

export const quitFlow = new QuitStore({
  rt: runtime,
  files,
  failed: (reason, update) =>
    notices.push('error', i18n.t(update ? 'quit.update.failed' : 'quit.failed', { reason })),
});
