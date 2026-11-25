// DEV ONLY. Attention (W3-11, AI-4): the notifications, the taskbar count and the tray answer as the
// core would, without Windows: a notification is "shown" only while the page has no focus, and
// every call is kept on `window.__monolithDevAttention` for scripts/ui-snapshot.mjs to read. What
// Windows and the core would send can be simulated there too, through the same handlers as the real
// thing: `click(sessionId, requestId)` (a notification; null opens the Inbox), `limitReset(label,
// model)` (one that Windows did not say) and `openInbox()` (the tray menu).

import type {
  LimitReset,
  NotificationsState,
  NotifyKind,
  NotifyOutcome,
  RequestId,
  SessionId,
  SettingsPage,
} from '$lib/runtime/types';
import { ok, type MockArea } from './registry';

interface DevAttention {
  notified: { kind: NotifyKind; sessionId: SessionId; requestId: RequestId | null; outcome: NotifyOutcome }[];
  /** What the core was told last. */
  state: { needsYou: number; working: boolean; unsaved: number } | null;
  settingsOpened: SettingsPage[];
  click(sessionId: SessionId | null, requestId?: RequestId | null): void;
  limitReset(label: string, model?: string | null): void;
  openInbox(): void;
}

type Target = { sessionId: SessionId | null; requestId: RequestId | null };

export const attention: MockArea = {
  flags: {
    'notify-off': 'Windows keeps the notifications back (Settings says so)',
    'notify-unsupported': 'a build that was not installed: Windows shows no notifications',
  },
  runtime: (world) => {
    const clicks = new Set<(target: Target) => void>();
    const resets = new Set<(reset: LimitReset) => void>();
    const inboxes = new Set<() => void>();
    const follow = <H>(set: Set<H>, handler: H): (() => void) => {
      set.add(handler);
      return () => set.delete(handler);
    };
    const status: NotificationsState = world.flags.has('notify-off')
      ? 'offInWindows'
      : world.flags.has('notify-unsupported')
        ? 'unsupported'
        : 'on';
    const log: DevAttention = {
      notified: [],
      state: null,
      settingsOpened: [],
      click: (sessionId, requestId = null) => clicks.forEach((h) => h({ sessionId, requestId })),
      limitReset: (label, model = null) =>
        resets.forEach((h) =>
          h({ profileId: 'mockwork', label, window: model, sessionId: null, notice: true }),
        ),
      openInbox: () => inboxes.forEach((h) => h()),
    };
    (globalThis as { __monolithDevAttention?: DevAttention }).__monolithDevAttention = log;
    return {
      attention: {
        notify: async (kind, sessionId, requestId) => {
          const outcome: NotifyOutcome = document.hasFocus() ? 'focused' : 'shown';
          log.notified.push({ kind, sessionId, requestId, outcome });
          return ok(outcome);
        },
        state: async (needsYou, working, unsaved) => {
          log.state = { needsYou, working, unsaved };
          return ok(null);
        },
        status: async () => ok(status),
        openSettings: async (page) => {
          log.settingsOpened.push(page);
          return ok(null);
        },
        onActivated: (handler) => follow(clicks, handler),
        onLimitReset: (handler) => follow(resets, handler),
        onOpenInbox: (handler) => follow(inboxes, handler),
      },
    };
  },
};
