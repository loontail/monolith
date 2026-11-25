// Settings, Save automatically: the open files follow the switch (workspace/store.svelte.ts).

import { untrack } from 'svelte';
import type { FilesStore } from './store.svelte';

/** `files` save themselves while `on` says so. Returns the end of it. */
export function followAutosave(files: FilesStore, on: () => boolean): () => void {
  return $effect.root(() => {
    $effect(() => {
      const now = on();
      untrack(() => files.autosaves(now));
    });
  });
}
