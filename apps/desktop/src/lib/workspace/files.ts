// The app's open-files store (W3-14), wired to the sessions store and the tab strip.

import type { LiveSession } from '$lib/stores/sessions.svelte';
import { app, layout, sessions } from '$lib/stores';
import type { ChatLike } from './agents';
import { FilesStore } from './store.svelte';

function chatLike(s: LiveSession): ChatLike {
  return {
    id: s.id,
    working: s.working,
    items: s.timeline.items,
    openCards: s.openCards,
    edits: s.timeline.edits,
    title: s.title ?? app.chat(s.id)?.session.title ?? '',
  };
}

export const files = new FilesStore({
  chats: () => [...sessions.live.values()].map(chatLike),
  chatsOf: (projectId) =>
    [...sessions.live.values()].filter((s) => app.chat(s.id)?.session.projectId === projectId).map(chatLike),
});

// The tab strip asks before it closes a file with unsaved edits, and says when one closed.
layout.closeHooks = {
  hold: (tabs) => files.hold(tabs),
  closed: (tabs) => files.closed(tabs),
};
files.closeNow = (ids) => layout.forceClose(ids);

// The window lost focus: what may autosave, saves (L11).
if (typeof window !== 'undefined') window.addEventListener('blur', () => files.flushAll());
