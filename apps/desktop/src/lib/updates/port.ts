// The UI's way to the app's own update (updates.rs): the generated bindings behind a swappable
// target, so tests and the dev mocks can stand in. Nothing here reaches the updater plugin's own
// commands: the page has none of them.

import { commands, events, type UpdateState_Serialize } from '$lib/ipc/bindings';
import { call } from '$lib/runtime';
import type { Result } from '$lib/runtime/types';

export type UpdateState = UpdateState_Serialize;

export interface UpdatesPort {
  /** -> `app_update_state()`: what is known now. */
  state(): Promise<Result<UpdateState>>;
  /** -> `app_update_check()`: "Check for updates", one request to the feed. */
  check(): Promise<Result<UpdateState>>;
  /**
   * -> `app_update_install()`: "Restart to update". Downloads and checks the update, then quits as
   * every quit does; its progress comes through `listen`.
   */
  install(): Promise<Result<null>>;
  /** `update-changed`; the answer stops listening. */
  listen(onchange: (state: UpdateState) => void): Promise<() => void>;
}

export const livePort: UpdatesPort = {
  state: () => call(() => commands.appUpdateState()),
  check: () => call(() => commands.appUpdateCheck()),
  install: () => call(() => commands.appUpdateInstall()),
  listen: async (onchange) => {
    try {
      return await events.updateChanged.listen((event) => onchange(event.payload.state));
    } catch {
      // No core: nothing changes.
      return () => {};
    }
  },
};

let target: UpdatesPort = livePort;

/** The port now (read on every call). */
export function updatesPort(): UpdatesPort {
  return target;
}

/** Replaces the port: the dev mocks and tests. */
export function useUpdatesPort(next: UpdatesPort): void {
  target = next;
}
