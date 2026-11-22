// The UI's only way to reach the core: the generated, typed bindings. Stores take an
// `Api` so tests can pass a fake; components import `api` from here. Debug builds can put
// the dev mocks behind `api` (useApi, called only from $lib/dev before anything loads).

import { commands, events, type RunningSession } from './bindings';

export type Api = Pick<
  typeof commands,
  | 'appInfo'
  | 'settingsGet'
  | 'settingsSet'
  | 'listProfiles'
  | 'listSessions'
  | 'openExternalUrl'
  | 'projectsList'
  | 'projectAdd'
  | 'projectRename'
  | 'projectRemove'
  | 'projectReveal'
  | 'openLogsFolder'
  | 'pickFolder'
>;

let target: Api = commands;

/** Forwards every call to the current target (the bindings, or the dev mocks). */
export const api: Api = new Proxy({} as Api, {
  get: (_, key) => target[key as keyof Api],
});

/** Replaces what `api` calls; only the dev mocks use it. */
export function useApi(next: Api): void {
  target = next;
}

/** The generated bindings themselves (the dev mocks pass some calls through). */
export const bindings: Api = commands;

/**
 * Quitting with running sessions (docs/design/session-runtime.md "Exit"): the core keeps
 * the window open and sends `quit-requested`; `answer(true)` stops the sessions and quits,
 * `answer(false)` cancels. Outside the app `onRequested` rejects (no event system).
 */
export const quit = {
  onRequested: (handler: (sessions: RunningSession[]) => void) =>
    events.quitRequested.listen((event) => handler(event.payload.sessions)),
  answer: (stopSessions: boolean) => commands.appQuit(stopSessions),
};

export type {
  AppInfo,
  AppWarning,
  IpcError,
  Profile,
  ProjectId,
  ProjectItem,
  RunningSession,
  SessionListItem,
  SessionStatus,
  SettingKey,
  StorageMode,
  Value,
  WarningCode,
} from './bindings';
