// The Context panel's reads (`ContextReads`) wired to the stores: the one place that calls
// `sessions.extensions.viewRead`, `sessions.context.readFiles` and `sessions.usage.viewReads`.
// Nothing else asks: not a chip, not a hidden chat, not a timer of its own.

import { untrack } from 'svelte';
import { sessions, win } from '$lib/stores';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import { ContextReads, type ContextView } from './reads';

/** Whether the chat's process can answer (it runs and has finished starting). */
export function processReady(session: LiveSession | null | undefined): boolean {
  return (
    !!session?.running && session.state !== null && session.state !== 'starting' && session.state !== 'exited'
  );
}

/** Call while the panel's view initializes; `view` says which chat it shows, whether it is open, and its tab. */
export function trackContextReads(
  view: () => { session: LiveSession | null | undefined; open: boolean; tab: ContextView['tab'] },
): ContextReads {
  const reads = new ContextReads({
    files: (id) => void sessions.context.readFiles(id),
    mcp: (id, opened) => sessions.extensions.viewRead(id, opened),
    usage: (id) => void sessions.usage.viewReads(id),
  });
  // Counts the times the window came back (not shown, so not state).
  let focus = 0;
  let focused = win.focused;
  $effect(() => {
    const { session, open, tab } = view();
    const now = win.focused;
    if (now && !focused) focus += 1;
    focused = now;
    reads.update({
      id: session?.id ?? null,
      open: open && win.visible,
      tab,
      ready: processReady(session),
      process: session?.parts.context.starts ?? 0,
      turns: session?.timeline.usage.turns ?? 0,
      focus,
    });
  });
  // A sign-in's reconnect is the end of a click, like Reconnect's answer: a server still pending
  // is followed while the panel shows that chat.
  $effect(() =>
    sessions.extensions.onSignInReconnected((id, read) => {
      if (id === untrack(view).session?.id) reads.after(read);
    }),
  );
  $effect(() => () => reads.dispose());
  return reads;
}
