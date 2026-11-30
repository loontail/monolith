// The app's open-files store, wired to the sessions store, the tab strip and the drafts.

import { useConflictKeeper } from '$lib/git/conflict/kept';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import { app, layout, sessions, settings } from '$lib/stores';
import type { ChatLike } from './agents';
import { archiveLocks } from './archiveLocks.svelte';
import { Drafts } from './drafts.svelte';
import { followAutosave } from './saving.svelte';
import { type FileDoc, FilesStore, followTextView } from './store.svelte';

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
  // An archive's password goes with its last tab.
  released: (doc) => {
    if (doc.root && !files.docAt(doc.target)) archiveLocks.forget(doc.root, doc.target.path);
  },
});

/** Reads a doc's file and its draft in the editor's chunk. */
function load(doc: FileDoc): Promise<void> {
  return import('./editor/buffer').then(({ loadDoc }) => loadDoc(doc, files));
}

/** The edits no save holds, kept until they are saved or discarded. */
export const drafts: Drafts = new Drafts(files, {
  tabs: () => layout.allTabs,
  open: (tab) => layout.open(tab, { keep: true, background: true }),
  untitled: (projectId, name) => layout.openUntitled(projectId, name, { background: true }),
  knowsChat: (id) => app.chat(id) !== undefined,
  load,
});
files.drafts = drafts;
drafts.follow();
// What is typed into a conflict view is one of them.
useConflictKeeper(drafts.conflicts);

// The tab strip asks before it closes a file with unsaved edits, and says when one closed.
layout.closeHooks = {
  hold: (tabs) => files.hold(tabs),
  closed: (tabs) => files.closed(tabs),
  dirty: (id) => files.isDirty(id),
};
files.closeNow = (ids) => layout.forceClose(ids);
followAutosave(files, () => settings.get('editor.autosave'));
// Wrap lines and Show spaces are the app's: a switch in one text's status line, or in Settings,
// shows in every open one.
followTextView(files, () => ({
  wrap: settings.get('editor.wrapLines'),
  whitespace: settings.get('editor.showSpaces'),
}));

// The window lost focus: what may autosave, saves.
if (typeof window !== 'undefined') window.addEventListener('blur', () => files.flushAll());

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
