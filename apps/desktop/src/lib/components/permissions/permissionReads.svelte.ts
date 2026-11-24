// D1 (ADR 0009) for one Permissions view (the panel's Permissions tab, Settings ›
// Permissions; W3-07): while the user has it open, the window is on screen and the chat's
// process is ready, it reads the rules once when it opens (`PermissionReads`), and again
// only on its Refresh click. Nothing else calls `permissions.read`: not a chip, not a
// hidden chat, not a timer.

import { PermissionReads } from '$lib/permissions/reads';
import { permissions, win } from '$lib/stores';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import { processReady } from '../extensions/mcpReads.svelte';

/** Call while a component initializes; `view` says which chat it shows and whether it is open. */
export function trackPermissionReads(
  view: () => { session: LiveSession | null | undefined; open: boolean },
): PermissionReads {
  const reads = new PermissionReads((id) => void permissions.read(id));
  $effect(() => {
    const { session, open } = view();
    reads.update(session?.id ?? null, open && win.visible, processReady(session));
  });
  $effect(() => () => reads.dispose());
  return reads;
}
