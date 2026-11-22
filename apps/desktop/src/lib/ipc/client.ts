// The UI's only way to reach the core: the generated, typed bindings. Stores take an
// `Api` so tests can pass a fake; components import `api` from here.

import { commands } from './bindings';

export type Api = Pick<
  typeof commands,
  'appInfo' | 'settingsGet' | 'settingsSet' | 'listProfiles' | 'listSessions' | 'openExternalUrl'
>;

export const api: Api = commands;

export type {
  AppInfo,
  AppWarning,
  IpcError,
  Profile,
  SessionListItem,
  SettingKey,
  StorageMode,
  Value,
  WarningCode,
} from './bindings';
