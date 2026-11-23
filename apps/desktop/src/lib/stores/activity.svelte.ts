// What a chat's CLI is doing besides the conversation, a sub-store of the session store
// (W2-00b): API retries shown on the Working row and the runtime's warning codes of this
// run. Background work (tasks, schedules) joins here; everything is shown, nothing acts.

import type { ChatEvent } from '$lib/chat/events';
import type { SessionPart } from './sessionParts';
import type { LiveSession } from './sessions.svelte';

/** One chat's activity (`session.parts.activity`). */
export class SessionActivity {
  /** The CLI retries an API call (attempt, of how many): shown on the Working row. */
  retrying = $state.raw<{ attempt: number | null; maxRetries: number | null } | null>(null);
  /** Runtime warning codes of this run. */
  warnings = $state.raw<string[]>([]);
}

export class ActivityStore implements SessionPart {
  onEvent(session: LiveSession, event: ChatEvent): void {
    switch (event.type) {
      case 'status':
        if (event.state !== 'working') session.retrying = null;
        break;
      case 'apiRetry':
        session.retrying = { attempt: event.attempt, maxRetries: event.maxRetries };
        break;
      case 'text':
      case 'textDelta':
        session.retrying = null;
        break;
      case 'warning':
        if (!session.warnings.includes(event.code)) session.warnings = [...session.warnings, event.code];
        break;
      default:
        break;
    }
  }
}
