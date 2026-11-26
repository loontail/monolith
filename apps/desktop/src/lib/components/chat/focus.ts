// Where the focus goes when a control of the transcript takes itself away.

import { tick } from 'svelte';
import { giveBack } from '$lib/components/ui/focus';

/**
 * Call it in a click on a control whose action mostly removes it (a message goes out again, the line
 * is no longer the last): once the rows changed, a focus that fell to the page goes to the
 * transcript (docs/design/redesign/chat.md 2.22). A dialog or menu the action opened keeps it.
 */
export function staysInLog(event: Event): void {
  const log = (event.currentTarget as HTMLElement | null)?.closest<HTMLElement>('[role="log"]');
  if (log) void tick().then(() => giveBack(null, [log]));
}
