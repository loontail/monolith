// Facts from the core: app info, startup warnings, projects and chats.

import type { Api, AppInfo, AppWarning, ProjectItem, SessionListItem } from '$lib/ipc/client';

export type AppApi = Pick<Api, 'appInfo' | 'listSessions' | 'projectsList'>;

/** The chats and the projects, as the core has them. */
export interface Lists {
  readonly sessions: readonly SessionListItem[];
  readonly projects: readonly ProjectItem[];
}

/** The answer of a call; null when it did not reach the core. */
async function ask<T>(call: () => Promise<T>): Promise<T | null> {
  try {
    return await call();
  } catch {
    return null;
  }
}

type Answer<T> = { status: 'ok'; data: T } | { status: 'error'; error: { message: string } } | null;

/** The row has every fact of `patch` already (`AppStore.patchSession`). */
function known(item: SessionListItem, patch: Parameters<AppStore['patchSession']>[1]): boolean {
  const { status, title, openInteractions, ts, archived, limitStop } = patch;
  const now = item.session.status;
  const last = item.lastEventAt ?? null;
  return (
    (status === undefined ||
      (status.state === now.state && JSON.stringify(status) === JSON.stringify(now))) &&
    (title === undefined || title === '' || title === item.session.title) &&
    (openInteractions === undefined || openInteractions === item.openInteractions) &&
    (ts === undefined || (last !== null && ts <= last)) &&
    (archived === undefined || archived === item.session.archived) &&
    (limitStop === undefined || limitStop === item.limitStop)
  );
}

export class AppStore {
  info = $state<AppInfo | null>(null);
  // The lists are replaced, never changed in place: two thousand chats are plain objects to read.
  /** In the core's order: by folder, so the projects of one parent folder stand together. */
  projects = $state.raw<ProjectItem[]>([]);
  /** Every chat, archived ones included. */
  sessions = $state.raw<SessionListItem[]>([]);
  /** The last call did not reach the core at all (e.g. the UI runs outside the app). */
  unreachable = $state(false);
  /** The first load is over, whatever came of it. */
  loaded = $state(false);
  /** A load is on its way: the first one, or "Try again". */
  loading = $state(false);
  /** The chats were read once; until then their list is empty only because it is not known. */
  chatsRead = $state(false);
  projectsRead = $state(false);
  /** Why the projects could not be read the last time; empty: the core was not reached. */
  projectsFailed = $state<string | null>(null);
  /** Null until both were read: nothing is concluded from what is not in them. */
  readonly lists: Lists | null = $derived(
    this.chatsRead && this.projectsRead ? { sessions: this.sessions, projects: this.projects } : null,
  );
  /** Settles once `lists` are there, however many loads that takes. */
  readonly known: Promise<void>;

  readonly #api: AppApi;
  #tellKnown: () => void = () => {};

  constructor(api: AppApi) {
    this.#api = api;
    this.known = new Promise((resolve) => (this.#tellKnown = resolve));
  }

  get warnings(): AppWarning[] {
    return this.info?.warnings ?? [];
  }

  async load(): Promise<void> {
    this.loading = true;
    const [info, sessions, projects] = await Promise.all([
      ask(() => this.#api.appInfo()),
      ask(() => this.#api.listSessions(true)),
      ask(() => this.#api.projectsList()),
    ]);
    if (info?.status === 'ok') this.info = info.data;
    this.#takeSessions(sessions);
    this.#takeProjects(projects);
    this.unreachable = [info, sessions, projects].includes(null);
    this.loading = false;
    this.loaded = true;
  }

  async reloadProjects(): Promise<void> {
    const projects = await ask(() => this.#api.projectsList());
    this.#takeProjects(projects);
    this.unreachable = projects === null;
  }

  async reloadSessions(): Promise<void> {
    const sessions = await ask(() => this.#api.listSessions(true));
    this.#takeSessions(sessions);
    this.unreachable = sessions === null;
  }

  /** A read that failed keeps the list there was. */
  #takeSessions(answer: Answer<SessionListItem[]>): void {
    if (answer?.status !== 'ok') return;
    this.sessions = answer.data;
    this.chatsRead = true;
    if (this.projectsRead) this.#tellKnown();
  }

  #takeProjects(answer: Answer<ProjectItem[]>): void {
    if (answer?.status !== 'ok') {
      this.projectsFailed = answer?.error.message ?? '';
      return;
    }
    this.projectsFailed = null;
    this.projects = answer.data;
    this.projectsRead = true;
    if (this.chatsRead) this.#tellKnown();
  }

  /**
   * Live facts of a running chat (status, title, open cards) between list reloads. `ts` is
   * the time of the event behind them: the row's last activity follows it and never moves
   * back, so opening (replaying) an older chat does not move it up. Facts it has already leave
   * the list as it is (every view that reads it is spared).
   */
  patchSession(
    id: string,
    patch: {
      status?: SessionListItem['session']['status'];
      title?: string;
      openInteractions?: number;
      ts?: number;
      /** Archived or back; not a sign of activity. */
      archived?: boolean;
      /** A turn refused at a limit, or null since a prompt or another turn end. */
      limitStop?: SessionListItem['limitStop'];
    },
  ): void {
    const index = this.sessions.findIndex((s) => s.session.id === id);
    const item = this.sessions[index];
    if (!item || known(item, patch)) return;
    const session = { ...item.session };
    if (patch.status) session.status = patch.status;
    if (patch.title !== undefined && patch.title !== '') session.title = patch.title;
    if (patch.archived !== undefined) session.archived = patch.archived;
    const last = item.lastEventAt ?? null;
    const next: SessionListItem = {
      ...item,
      session,
      openInteractions: patch.openInteractions ?? item.openInteractions,
      limitStop: patch.limitStop !== undefined ? patch.limitStop : item.limitStop,
      lastEventAt: patch.ts !== undefined && (last === null || patch.ts > last) ? patch.ts : last,
    };
    this.sessions = this.sessions.with(index, next);
  }

  /** A deleted chat leaves the list. */
  removeSession(id: string): void {
    this.sessions = this.sessions.filter((s) => s.session.id !== id);
  }

  project(id: string): ProjectItem | undefined {
    return this.projects.find((p) => p.id === id);
  }

  chat(id: string): SessionListItem | undefined {
    return this.sessions.find((s) => s.session.id === id);
  }
}
