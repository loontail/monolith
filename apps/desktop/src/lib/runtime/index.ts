// The runtime the stores use. Phase A builds have no session runtime: `notConnected`
// answers every call with `unavailable`, and the UI shows that plainly. Debug builds can
// swap in the dev mocks (`useRuntime`, called only from $lib/dev).

import type { Runtime } from './ports';
import type { CommandError, Result } from './types';

export type * from './ports';
export type * from './types';

export const NOT_CONNECTED: CommandError = {
  kind: 'unavailable',
  code: 'runtimeMissing',
  message: 'The session runtime is not part of this build yet.',
};

const refuse = async (): Promise<Result<never>> => ({ status: 'error', error: NOT_CONNECTED });

export const notConnected: Runtime = {
  available: false,
  profiles: {
    list: refuse,
    create: refuse,
    loginStart: refuse,
    checkSignIn: refuse,
    adoptDefaultDetect: refuse,
    adoptDefault: refuse,
    update: refuse,
    logout: refuse,
    remove: refuse,
  },
  sessions: {
    start: refuse,
    resume: refuse,
    terminals: refuse,
    attachTerminal: refuse,
    attachEvents: refuse,
    sendText: refuse,
    interrupt: refuse,
    stop: refuse,
  },
  interactions: { open: refuse, answer: refuse },
  cli: { status: refuse },
};

let current: Runtime = notConnected;

/** The runtime in use now (stores read it on every call). */
export function runtime(): Runtime {
  return current;
}

/** Replaces the runtime; only the dev mocks call this, before the stores load. */
export function useRuntime(next: Runtime): void {
  current = next;
}

/** Runs a runtime call and turns a thrown error into a `platform` error result. */
export async function call<T>(run: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await run();
  } catch (e) {
    return {
      status: 'error',
      error: { kind: 'platform', code: null, message: e instanceof Error ? e.message : String(e) },
    };
  }
}
