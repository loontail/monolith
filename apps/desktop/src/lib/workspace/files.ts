// The app's open-files store, wired to the sessions store and the tab strip.

import type { LiveSession } from '$lib/stores/sessions.svelte';
import { layout, sessions, settings } from '$lib/stores';
import type { ChatLike } from './agents';
import { followAutosave } from './saving.svelte';
import { type FileDoc, FilesStore } from './store.svelte';
import { UntitledTexts } from './untitled.svelte';

function chatLike(s: LiveSession) {
  return {
    id: s.id,
    working: s.working,
    items: s.timeline.items,
    openCards: s.openCards,
  } satisfies ChatLike;
}

export const files: FilesStore = new FilesStore({
  chats: () => [...sessions.live.values()].map(chatLike),
});

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Unsaved new files. */
export const untitled: UntitledTexts = new UntitledTexts(storage(), (ids) => layout.forceClose(ids));

// The tab strip asks before it closes a file with unsaved edits, and says when one closed.
layout.closeHooks = {
  hold: (tabs) => [...files.hold(tabs), ...untitled.hold(tabs)],
  closed: (tabs) => {
    files.closed(tabs);
    untitled.forget(tabs.filter((tab) => tab.untitled !== undefined).map((tab) => tab.id));
  },
  dirty: (id) => files.isDirty(id) || untitled.isDirty(id),
};
files.closeNow = (ids) => layout.forceClose(ids);
followAutosave(files, () => settings.get('editor.autosave'));

// The window lost focus: what may autosave, saves (L11).
if (typeof window !== 'undefined') {
  window.addEventListener('blur', () => files.flushAll());
  window.addEventListener('pagehide', () => untitled.flush());
}

/**
 * Reads a file again, in another encoding when one is named; never over unsaved edits. The editor's
 * chunk reads it.
 */
export async function reopenDoc(doc: FileDoc, encoding: string | null): Promise<void> {
  if (doc.isDirty || doc.loading) return;
  doc.loading = import('./editor/buffer')
    .then(({ loadDoc }) => loadDoc(doc, files, encoding))
    .finally(() => {
      doc.loading = null;
    });
  await doc.loading;
}
