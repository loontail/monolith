// Why the panel's Compact buttons (the header's Compact now, the home's near the limit, the
// conversation's Compact… in Everything by size) cannot be pressed now: the chat compacts, works,
// or has no messages yet. Each asks for a focus first (CompactDialog) and sends nothing on its own.

import type { Translate } from '$lib/context/format';
import type { LiveSession } from '$lib/stores/sessions.svelte';

/** Undefined when the chat can be compacted now. */
export function compactWhy(session: LiveSession, t: Translate): string | undefined {
  if (session.parts.context.compacting) return t('ctx.usage.compacting');
  if (session.working) return t('ctx.usage.compactBusy');
  return session.timeline.items.some((i) => i.kind === 'user') ? undefined : t('ctx.usage.compactEmpty');
}
