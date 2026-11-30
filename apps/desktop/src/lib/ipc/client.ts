// The UI's only way to reach the core: the generated, typed bindings. Stores take an
// `Api` so tests can pass a fake; components import `api` from here. Debug builds can put
// the dev mocks behind `api` (useApi, called only from $lib/dev before anything loads).

import { commands } from './bindings';

export type Api = Pick<
  typeof commands,
  | 'appInfo'
  | 'settingsGet'
  | 'settingsGetAll'
  | 'settingsSet'
  | 'listSessions'
  | 'chatsSearch'
  | 'openExternalUrl'
  | 'projectsList'
  | 'projectAdd'
  | 'projectCreate'
  | 'projectPlace'
  | 'projectRename'
  | 'projectReveal'
  | 'projectSettingsGet'
  | 'projectFolderAdd'
  | 'projectFolderRemove'
  | 'projectRelocate'
  | 'projectRemove'
  | 'projectDiscard'
  | 'projectRunning'
  | 'projectWorktreeGet'
  | 'projectWorktreeSet'
  | 'projectMetas'
  | 'projectSetLook'
  | 'projectSetPins'
  | 'projectPinChats'
  | 'openLogsFolder'
  | 'openDataFolder'
  | 'openLicenses'
  | 'profileOpenFolder'
  | 'pickFolder'
  | 'programsStatus'
  | 'appUpdateCheck'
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

export type {
  AppInfo,
  AppWarning,
  ChatHit_Serialize as ChatHit,
  IpcError,
  LimitStop,
  Profile,
  ProgramId,
  ProgramRow_Serialize as ProgramRow,
  ProjectId,
  ProjectItem,
  ProjectLook_Serialize as ProjectLookStored,
  ProjectMeta_Serialize as ProjectMeta,
  ProjectPlace_Serialize as ProjectPlace,
  ProjectSettings_Serialize as ProjectSettings,
  ProjectWorktree_Serialize as ProjectWorktree,
  ProjectWorktreeChange_Deserialize as ProjectWorktreeChange,
  SessionListItem,
  SessionStatus,
  SettingKey,
  StorageMode,
  TrustSummary_Serialize as TrustSummary,
  UpdateInfo,
  Value,
  WarningCode,
} from './bindings';
