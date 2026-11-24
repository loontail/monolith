// DEV ONLY. The app's lifetime in the dev mocks (ADR 0027): "Open when Windows starts" as a value in
// memory, and quits, which end nothing here. `window.__monolithDevLifetime.quit(sessions)` sends
// what the core sends for a quit; the answers are kept there for scripts/ui-snapshot.mjs.

import type { AutostartView, BusySession } from '$lib/runtime/types';
import { fail, ok, type MockArea } from './registry';

interface DevLifetime {
  /** The quits asked for in the app ("Quit Monolith"). */
  requested: number;
  /** The answers: quit (true) or cancel. */
  answers: boolean[];
  quit(sessions: BusySession[]): void;
}

export const lifetime: MockArea = {
  flags: {
    'autostart-on': 'Windows opens the app when it starts',
    'autostart-blocked': "the entry is there, but Windows' own switch is off",
    'autostart-refused': 'Windows refuses to write the entry',
  },
  runtime: (world) => {
    let autostart: AutostartView = {
      on: world.flags.has('autostart-on'),
      blocked: world.flags.has('autostart-blocked') ? 'windows' : null,
    };
    const handlers = new Set<(sessions: BusySession[]) => void>();
    const log: DevLifetime = {
      requested: 0,
      answers: [],
      quit: (sessions) => handlers.forEach((h) => h(sessions)),
    };
    (globalThis as { __monolithDevLifetime?: DevLifetime }).__monolithDevLifetime = log;
    return {
      lifetime: {
        autostart: async () => ok(autostart),
        setAutostart: async (on) => {
          if (world.flags.has('autostart-refused'))
            return fail('', 'Access is denied. (os error 5)', 'platform');
          autostart = { on, blocked: null };
          return ok(autostart);
        },
        onQuitRequested: (handler) => {
          handlers.add(handler);
          return () => handlers.delete(handler);
        },
        answerQuit: async (stopSessions) => {
          log.answers.push(stopSessions);
          // The real app would be gone; here the dialog stays at "Stopping…".
          return stopSessions ? new Promise(() => {}) : ok(null);
        },
        requestQuit: async () => {
          log.requested++;
          log.quit([]);
          return ok(null);
        },
      },
    };
  },
};
