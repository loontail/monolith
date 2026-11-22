// Facts from the core: app info, startup warnings, profiles and sessions (both empty
// until Phase 2).

import type { Api, AppInfo, AppWarning, Profile, SessionListItem } from '$lib/ipc/client';

export type AppApi = Pick<Api, 'appInfo' | 'listProfiles' | 'listSessions'>;

export class AppStore {
  info = $state<AppInfo | null>(null);
  profiles = $state<Profile[]>([]);
  sessions = $state<SessionListItem[]>([]);
  /** True when the core could not be reached at all (e.g. the UI runs outside the app). */
  unreachable = $state(false);
  loaded = $state(false);

  readonly #api: AppApi;

  constructor(api: AppApi) {
    this.#api = api;
  }

  get warnings(): AppWarning[] {
    return this.info?.warnings ?? [];
  }

  async load(): Promise<void> {
    try {
      const [info, profiles, sessions] = await Promise.all([
        this.#api.appInfo(),
        this.#api.listProfiles(),
        this.#api.listSessions(true),
      ]);
      if (info.status === 'ok') this.info = info.data;
      if (profiles.status === 'ok') this.profiles = profiles.data;
      if (sessions.status === 'ok') this.sessions = sessions.data;
    } catch {
      this.unreachable = true;
    } finally {
      this.loaded = true;
    }
  }
}
