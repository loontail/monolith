// DEV ONLY. Attention (W3-11): the notifications and the taskbar count answer as the core
// would, without Windows: a notification is "shown" only while the page has no focus, and
// every call is kept on `window.__dardanusDevAttention` for scripts/ui-snapshot.mjs to read.
// A notification click can be simulated with its `click(sessionId, requestId)`, which goes
// through the same `onActivated` handler as a real one (it only opens the chat or the card).

import type { NotifyKind, NotifyOutcome, RequestId, SessionId } from '$lib/runtime/types';
import { ok, type MockArea } from './registry';

interface DevAttention {
  notified: { kind: NotifyKind; sessionId: SessionId; requestId: RequestId | null; outcome: NotifyOutcome }[];
  badge: number | null;
  click(sessionId: SessionId, requestId?: RequestId | null): void;
}

type Handler = (target: { sessionId: SessionId; requestId: RequestId | null }) => void;

export const attention: MockArea = {
  flags: {},
  runtime: () => {
    let handler: Handler | null = null;
    const log: DevAttention = {
      notified: [],
      badge: null,
      click: (sessionId, requestId = null) => handler?.({ sessionId, requestId }),
    };
    (globalThis as { __dardanusDevAttention?: DevAttention }).__dardanusDevAttention = log;
    return {
      attention: {
        notify: async (kind, sessionId, requestId) => {
          const outcome: NotifyOutcome = document.hasFocus() ? 'focused' : 'shown';
          log.notified.push({ kind, sessionId, requestId, outcome });
          return ok(outcome);
        },
        badge: async (count) => {
          log.badge = count;
          return ok(null);
        },
        onActivated: (next) => {
          handler = next;
          return () => {
            if (handler === next) handler = null;
          };
        },
      },
    };
  },
};
