// The warnings that need the user now, a sub-store of the session store (W2-00b): BT-05.
// Two runtime warnings mean the chat should stop: `runtimeFilesChanged` (Monolith's files
// for the chat changed while it ran; its requests are denied, ADR 0003 T2) and
// `internalError` (a handler failed; requests are denied and sends held for the rest of this
// app run). Each shows a persistent banner above the composer, with Stop while the process
// runs. The banner only informs: Stop is the user's click (C4). Other warning codes are
// notes in the conversation (W2-05).

import type { ChatEvent } from '$lib/chat/events';
import type { SessionPart } from './sessionParts';
import type { LiveSession } from './sessions.svelte';

/** The warning codes with a banner, the more serious last. */
export const BANNER_CODES = ['runtimeFilesChanged', 'internalError'] as const;
export type BannerCode = (typeof BANNER_CODES)[number];

const isBanner = (code: string): code is BannerCode => (BANNER_CODES as readonly string[]).includes(code);

/** One chat's banner (`session.parts.alerts`). */
export class SessionAlerts {
  banner = $state<BannerCode | null>(null);
}

export class AlertsStore implements SessionPart {
  onEvent(session: LiveSession, event: ChatEvent): void {
    const part = session.parts.alerts;
    switch (event.type) {
      case 'warning':
        if (!isBanner(event.code)) break;
        // An internal error stays the banner once it came (it is the more serious).
        if (part.banner !== 'internalError') part.banner = event.code;
        break;
      case 'processStarted':
        // A new process has fresh runtime files (and a faulted chat starts none).
        part.banner = null;
        break;
      case 'processExited':
        // Its files go with it; an internal error holds the chat's sends for this app run.
        if (part.banner === 'runtimeFilesChanged') part.banner = null;
        break;
      case 'replayDone':
        // History of a process that no longer runs (or of an earlier app run).
        if (!event.running) part.banner = null;
        break;
      default:
        break;
    }
  }
}
