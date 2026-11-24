// D1 (ADR 0009) for one Usage view (the panel's Usage tab, the context ring's popover):
// while the user has it open and the window is on screen, it asks the runtime for the
// CLI's context breakdown and applied effort when it opens, then at most once after each
// finished turn (`UsageReads`). The runtime bounds the requests again. Nothing else calls
// `sessions.usage.viewReads`: not the always-visible ring itself, not a hidden chat, not a
// timer.

import { UsageReads } from '$lib/chat/usage';
import { sessions, win } from '$lib/stores';
import type { LiveSession } from '$lib/stores/sessions.svelte';

/** Call while a component initializes; `view` says which chat it shows and whether it is open. */
export function trackUsageReads(
  view: () => { session: LiveSession | null | undefined; open: boolean },
): void {
  const reads = new UsageReads((id) => void sessions.usage.viewReads(id));
  $effect(() => {
    const { session, open } = view();
    reads.update(
      session?.id ?? null,
      open && win.visible,
      session?.running ?? false,
      session?.timeline.usage.turns ?? 0,
    );
  });
}
