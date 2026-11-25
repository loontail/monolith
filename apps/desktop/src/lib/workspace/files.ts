// The app's open-files store (W3-14) and the review queue (W4-03), wired to the sessions store
// and the tab strip.

import type { LiveSession } from '$lib/stores/sessions.svelte';
import { app, layout, sessions, settings } from '$lib/stores';
import { type ChatLike, normPath } from './agents';
import { ReviewQueue } from './review.svelte';
import { followAutosave } from './saving.svelte';
import { FilesStore } from './store.svelte';
import { UntitledTexts } from './untitled.svelte';

function chatLike(s: LiveSession) {
  return {
    id: s.id,
    working: s.working,
    items: s.timeline.items,
    openCards: s.openCards,
    edits: s.timeline.edits,
    title: s.title ?? app.chat(s.id)?.session.title ?? '',
  } satisfies ChatLike;
}

/** The live chats of a project as the review queue reads them: only titles and edits. */
export const reviewChatsOf = (projectId: string) =>
  [...sessions.live.values()]
    .filter((s) => app.chat(s.id)?.session.projectId === projectId)
    .map((s) => ({
      id: s.id,
      title: s.title ?? app.chat(s.id)?.session.title ?? '',
      edits: s.timeline.edits,
    }));

/** The live chats of a project. */
export const chatsOf = (projectId: string) =>
  [...sessions.live.values()].filter((s) => app.chat(s.id)?.session.projectId === projectId).map(chatLike);

export const files: FilesStore = new FilesStore({
  chats: () => [...sessions.live.values()].map(chatLike),
  chatsOf,
  waits: (chatId, key) => review.hasPending(chatId, key),
});

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export const review: ReviewQueue = new ReviewQueue({
  chat: (id) => {
    const s = sessions.get(id);
    return s ? chatLike(s) : null;
  },
  openDocs: (key) => [...files.docs.values()].filter((d) => normPath(d.path) === key),
  agentWriting: (path) => files.agentWriting(path),
  storage: storage(),
});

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
