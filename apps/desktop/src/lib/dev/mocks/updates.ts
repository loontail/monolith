// DEV ONLY. The app's own update in the dev mocks (its own port, $lib/updates/port): a build that
// checks, what the core found, and "Restart to update", whose download moves in steps and whose
// restart asks as a quit does (lifetime.ts), where nothing ends. Nothing reaches a feed.

import type { UpdateState, UpdatesPort } from '$lib/updates/port';
import { useUpdatesPort } from '$lib/updates/port';
import { fail, ok, wait, type MockArea } from './registry';
import type { MockWorld } from './world';

const VERSION = '0.2.0';
/** The package's size, as the server says it. */
const SIZE = 18_400_000;

export const UPDATE_FLAGS = {
  'update-feed': 'a build that checks for updates: there is none newer',
  'update-available': 'the core found version 0.2.0; nothing was downloaded',
  'update-downloading': 'version 0.2.0 downloads, 45 %',
  'update-ready': 'version 0.2.0 is downloaded; its restart was cancelled',
  'update-failed': 'the download of 0.2.0 got no answer',
  'update-dmg': 'macOS: the app runs from its disk image, so 0.2.0 cannot replace it',
  'update-offline': 'Check for updates gets no answer',
} as const;

/** The build checks for updates (AppInfo.updateFeed). */
export const checksUpdates = (world: MockWorld): boolean =>
  Object.keys(UPDATE_FLAGS).some((flag) => world.flags.has(flag));

function first(world: MockWorld): UpdateState {
  const has = (flag: keyof typeof UPDATE_FLAGS) => world.flags.has(flag);
  if (has('update-downloading'))
    return { kind: 'downloading', version: VERSION, received: SIZE * 0.45, total: SIZE };
  if (has('update-ready')) return { kind: 'ready', version: VERSION };
  if (has('update-failed'))
    return { kind: 'failed', version: VERSION, code: 'offline', message: 'the connection was reset' };
  if (has('update-available') || has('update-dmg')) return { kind: 'available', version: VERSION };
  return { kind: 'none' };
}

interface DevLifetime {
  quit(sessions: [], update?: string): void;
}

class MockUpdates {
  #state: UpdateState;
  readonly #listeners = new Set<(state: UpdateState) => void>();
  readonly #world: MockWorld;

  constructor(world: MockWorld) {
    this.#world = world;
    this.#state = first(world);
  }

  #set(state: UpdateState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener(state);
  }

  async #install(): Promise<void> {
    const version = VERSION;
    if (this.#world.flags.has('update-dmg')) {
      const message = 'the app cannot be replaced where it runs from';
      this.#set({ kind: 'failed', version, code: 'readOnly', message });
      return;
    }
    for (let received = 0; received < SIZE; received += SIZE / 8) {
      this.#set({ kind: 'downloading', version, received, total: SIZE });
      await wait(250);
    }
    this.#set({ kind: 'ready', version });
    // The restart asks as a quit does; here nothing ends.
    (globalThis as { __monolithDevLifetime?: DevLifetime }).__monolithDevLifetime?.quit([], version);
  }

  port(): UpdatesPort {
    return {
      state: async () => ok(this.#state),
      check: async () => {
        await wait(300);
        if (this.#world.flags.has('update-offline'))
          return fail('offline', 'the server took too long', 'unavailable');
        return ok(this.#state);
      },
      install: async () => {
        if (this.#state.kind === 'none') return fail('nothingToInstall', 'no newer version is known');
        if (this.#state.kind === 'ready') {
          (globalThis as { __monolithDevLifetime?: DevLifetime }).__monolithDevLifetime?.quit([], VERSION);
          return ok(null);
        }
        if (this.#state.kind === 'downloading' || this.#state.kind === 'restarting') return ok(null);
        await this.#install();
        return this.#state.kind === 'failed'
          ? fail(this.#state.code, this.#state.message, 'unavailable')
          : ok(null);
      },
      listen: async (onchange) => {
        this.#listeners.add(onchange);
        return () => this.#listeners.delete(onchange);
      },
    };
  }
}

export const updates: MockArea = {
  flags: UPDATE_FLAGS,
  init: (world) => useUpdatesPort(new MockUpdates(world).port()),
};
