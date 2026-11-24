// D1 (ADR 0009) for one Extensions view (the panel's Extensions tab, the Session popover):
// while the user has it open, the window is on screen and the chat's process is ready, it
// asks for the MCP servers' status on open and for the follow-ups the answer asks for
// (`McpReads`). Nothing else calls `sessions.extensions.viewRead`: not the composer chip,
// not a hidden chat, not another timer.

import { McpReads } from '$lib/extensions/reads';
import { sessions, win } from '$lib/stores';
import type { LiveSession } from '$lib/stores/sessions.svelte';

/** Whether the chat's process can answer (it runs and has finished starting). */
export function processReady(session: LiveSession | null | undefined): boolean {
  return (
    !!session?.running && session.state !== null && session.state !== 'starting' && session.state !== 'exited'
  );
}

/** Call while a component initializes; `view` says which chat it shows and whether it is open. */
export function trackMcpReads(
  view: () => { session: LiveSession | null | undefined; open: boolean },
): McpReads {
  const reads = new McpReads((id, opened) => sessions.extensions.viewRead(id, opened));
  $effect(() => {
    const { session, open } = view();
    reads.update(session?.id ?? null, open && win.visible, processReady(session));
  });
  $effect(() => () => reads.dispose());
  return reads;
}
