// DEV ONLY. The app's lifetime in the dev mocks: "Open when Windows starts" as a value in
// memory, and quits, which end nothing here. `window.__monolithDevLifetime.quit(sessions, update?)`
// sends what the core sends for a quit (with `update`, the restart into that version of the app);
// the answers are kept there for scripts/ui-snapshot.mjs.

import type { AutostartView, BusySession, QuitAnswer, QuitRequested } from '$lib/runtime/types';
import { fail, ok, type MockArea } from './registry';

interface DevLifetime {
  /** The quits asked for in the app ("Quit Monolith"). */
  requested: number;
  /** The answers, as the core would hear them. */
  answers: QuitAnswer[];
  quit(sessions: BusySession[], update?: string): void;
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
    const handlers = new Set<(quit: QuitRequested) => void>();
    let request = 0;
    const log: DevLifetime = {
      requested: 0,
      answers: [],
      quit: (sessions, update) => {
        request++;
        handlers.forEach((h) => h({ request, sessions, update: update ?? null }));
      },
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
        answerQuit: async (_request, answer) => {
          log.answers.push(answer);
          // The real app would be gone; here the dialog stays at "Stopping…".
          return answer.kind === 'quit' ? new Promise(() => {}) : ok({ kind: 'noted' });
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
