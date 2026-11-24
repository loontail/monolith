// Bypass permissions in a chat (ADR 0011, W3-03, W3-03b): the chat's opt-in as the runtime
// reports it after the user's click in Monolith's dialog. The notices that go with it
// (`bypassOn`, `bypassOff`, `bypassRestart`, `bypassUnavailable`, `bypassEnded`) are
// Monolith's own `notification` events and show on the timeline as notices. Shown only:
// nothing here turns bypass on (constraint 11).

import type { EventParsers } from './registry';

export type BypassEvent = {
  type: 'bypassChanged';
  /** The chat's opt-in now. */
  optIn: boolean;
  /** A process launched with the other setting runs: it restarts at the next message. */
  restartAtNextMessage: boolean;
};

export const bypassParsers: EventParsers<BypassEvent> = {
  bypassChanged: ({ p, base }) => ({
    ...base,
    type: 'bypassChanged',
    optIn: p.optIn === true,
    restartAtNextMessage: p.restartAtNextMessage === true,
  }),
};
