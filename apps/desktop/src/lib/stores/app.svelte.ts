// Facts from the core: app info, startup warnings, profiles, projects and chats.

import type { Api, AppInfo, AppWarning, Profile, ProjectItem, SessionListItem } from '$lib/ipc/client';

export type AppApi = Pick<Api, 'appInfo' | 'listProfiles' | 'listSessions' | 'projectsList'>;

export class AppStore {
  info = $state<AppInfo | null>(null);
  // The lists are replaced, never changed in place: two thousand chats are plain objects to read.
  profiles = $state.raw<Profile[]>([]);
  projects = $state.raw<ProjectItem[]>([]);
  /** Every chat, archived ones included. */
  sessions = $state.raw<SessionListItem[]>([]);
  /** True when the core could not be reached at all (e.g. the UI runs outside the app). */
  unreachable = $state(false);
  /** The chats or the projects could not be read. */
  failed = $state(false);
  /** They are being read. */
  loading = $state(false);
  /** They were read once, with or without success. */
  loaded = $state(false);

  readonly #api: AppApi;

  constructor(api: AppApi) {
    this.#api = api;
  }

  get warnings(): AppWarning[] {
    return this.info?.warnings ?? [];
  }

  async load(): Promise<void> {
    this.loading = true;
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
      this.unreachable = false;
      this.failed = sessions.status === 'error' || projects.status === 'error';
    } catch {
      this.unreachable = true;
      this.failed = true;
    } finally {
      this.loading = false;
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

  async reloadSessions(): Promise<void> {
    try {
      const sessions = await this.#api.listSessions(true);
      if (sessions.status === 'ok') this.sessions = sessions.data;
    } catch {
      this.unreachable = true;
    }
  }

  async reloadProfiles(): Promise<void> {
    try {
      const profiles = await this.#api.listProfiles();
      if (profiles.status === 'ok') this.profiles = profiles.data;
    } catch {
      this.unreachable = true;
    }
  }

  /**
   * Live facts of a running chat (status, title, open cards) between list reloads. `ts` is
   * the time of the event behind them: the row's last activity follows it and never moves
   * back, so opening (replaying) an older chat does not move it up (CU-07).
   */
  patchSession(
    id: string,
    patch: {
      status?: SessionListItem['session']['status'];
      title?: string;
      openInteractions?: number;
      ts?: number;
      /** Archived or back (W3-08); not a sign of activity. */
      archived?: boolean;
    },
  ): void {
    const index = this.sessions.findIndex((s) => s.session.id === id);
    const item = this.sessions[index];
    if (!item) return;
    const session = { ...item.session };
    if (patch.status) session.status = patch.status;
    if (patch.title !== undefined && patch.title !== '') session.title = patch.title;
    if (patch.archived !== undefined) session.archived = patch.archived;
    const last = item.lastEventAt ?? null;
    const next: SessionListItem = {
      ...item,
      session,
      openInteractions: patch.openInteractions ?? item.openInteractions,
      lastEventAt: patch.ts !== undefined && (last === null || patch.ts > last) ? patch.ts : last,
    };
    this.sessions = this.sessions.with(index, next);
  }

  /** A deleted chat leaves the list (W3-08). */
  removeSession(id: string): void {
    this.sessions = this.sessions.filter((s) => s.session.id !== id);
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
