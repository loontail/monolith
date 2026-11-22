// Facts from the core: app info, startup warnings, profiles, projects and chats.

import type { Api, AppInfo, AppWarning, Profile, ProjectItem, SessionListItem } from '$lib/ipc/client';

export type AppApi = Pick<Api, 'appInfo' | 'listProfiles' | 'listSessions' | 'projectsList'>;

export class AppStore {
  info = $state<AppInfo | null>(null);
  profiles = $state<Profile[]>([]);
  projects = $state<ProjectItem[]>([]);
  /** Every chat, archived ones included. */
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
      const [info, profiles, sessions, projects] = await Promise.all([
        this.#api.appInfo(),
        this.#api.listProfiles(),
        this.#api.listSessions(true),
        this.#api.projectsList(),
      ]);
      if (info.status === 'ok') this.info = info.data;
      if (profiles.status === 'ok') this.profiles = profiles.data;
      if (sessions.status === 'ok') this.sessions = sessions.data;
      if (projects.status === 'ok') this.projects = sortProjects(projects.data);
    } catch {
      this.unreachable = true;
    } finally {
      this.loaded = true;
    }
  }

  async reloadProjects(): Promise<void> {
    try {
      const projects = await this.#api.projectsList();
      if (projects.status === 'ok') this.projects = sortProjects(projects.data);
    } catch {
      this.unreachable = true;
    }
  }

  project(id: string): ProjectItem | undefined {
    return this.projects.find((p) => p.id === id);
  }

  profile(id: string): Profile | undefined {
    return this.profiles.find((p) => p.id === id);
  }

  chat(id: string): SessionListItem | undefined {
    return this.sessions.find((s) => s.session.id === id);
  }
}

/** Projects by name (the sidebar order), then by folder. */
export function sortProjects(projects: readonly ProjectItem[]): ProjectItem[] {
  return [...projects].sort(
    (a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) ||
      a.path.localeCompare(b.path),
  );
}
