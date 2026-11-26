// What Settings, Projects knows of each project besides its name and folder (docs/design/redesign/
// accounts-settings.md 2.7, 5.2): the folders its chats get, its trust as it is now, and the moves
// that change them. Read when the page shows a project and after each change; what could not be done
// is said in the place it was asked for.

import type { Api, ProjectId, ProjectSettings, ProjectItem } from '$lib/ipc/client';
import type { SessionId } from '$lib/runtime/types';

export type ProjectSettingsApi = Pick<
  Api,
  'pickFolder' | 'projectSettingsGet' | 'projectFolderAdd' | 'projectFolderRemove' | 'projectRelocate'
>;

export interface ProjectSettingsHooks {
  /** The list of projects, after one is elsewhere. */
  reloadProjects(): Promise<void>;
  /** Takes a folder of one chat away (the chat's own list): null, or why not. */
  removeChatFolder(chat: SessionId, folder: string): Promise<string | null>;
}

/** What a move became: done, not done because of `reason`, or given up by the user. */
export type Moved = { ok: true } | { ok: false; reason: string | null };

type Reply<T> = { status: 'ok'; data: T } | { status: 'error'; error: { message: string } };

const DONE: Moved = { ok: true };

export class ProjectSettingsStore {
  /** By project, as it was read last. */
  known = $state.raw<Readonly<Record<ProjectId, ProjectSettings>>>({});
  /** Why a project's could not be read. */
  failed = $state.raw<Readonly<Record<ProjectId, string>>>({});

  readonly #api: ProjectSettingsApi;
  readonly #hooks: ProjectSettingsHooks;
  /** The last read of each project: an earlier answer that comes later is no news. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  readonly #reads = new Map<ProjectId, number>();
  #picking = false;

  constructor(api: ProjectSettingsApi, hooks: ProjectSettingsHooks) {
    this.#api = api;
    this.#hooks = hooks;
  }

  of(id: ProjectId): ProjectSettings | undefined {
    return this.known[id];
  }

  async load(id: ProjectId): Promise<void> {
    const read = (this.#reads.get(id) ?? 0) + 1;
    this.#reads.set(id, read);
    const reply = await this.#call(() => this.#api.projectSettingsGet(id));
    if (this.#reads.get(id) !== read) return;
    if (reply.status === 'ok') this.#take(id, reply.data);
    else this.failed = { ...this.failed, [id]: reply.error.message };
  }

  #take(id: ProjectId, settings: ProjectSettings): void {
    this.known = { ...this.known, [id]: settings };
    this.failed = Object.fromEntries(Object.entries(this.failed).filter(([key]) => key !== id));
  }

  /** "Add folder": the folder the user picks. */
  addFolder(id: ProjectId): Promise<Moved> {
    return this.#picked(async (path) => {
      const reply = await this.#call(() => this.#api.projectFolderAdd(id, path));
      if (reply.status === 'ok') this.#take(id, reply.data);
      return reply;
    });
  }

  async removeFolder(id: ProjectId, path: string): Promise<Moved> {
    const reply = await this.#call(() => this.#api.projectFolderRemove(id, path));
    if (reply.status === 'ok') this.#take(id, reply.data);
    return moved(reply);
  }

  /** Takes a folder of one of the project's chats away. */
  async removeChatFolder(id: ProjectId, chat: SessionId, path: string): Promise<Moved> {
    const reason = await this.#hooks.removeChatFolder(chat, path);
    await this.load(id);
    return reason === null ? DONE : { ok: false, reason };
  }

  /** "Locate": the project is in the folder the user picks. */
  locate(id: ProjectId): Promise<Moved> {
    return this.#picked(async (path) => {
      const reply = await this.#call<ProjectItem>(() => this.#api.projectRelocate(id, path));
      if (reply.status === 'ok') {
        await this.#hooks.reloadProjects();
        await this.load(id);
      }
      return reply;
    });
  }

  /** A folder of the user's, one picker at a time. */
  async #picked(then: (path: string) => Promise<Reply<unknown>>): Promise<Moved> {
    if (this.#picking) return { ok: false, reason: null };
    this.#picking = true;
    try {
      const picked = await this.#call(() => this.#api.pickFolder());
      if (picked.status === 'error') return moved(picked);
      if (picked.data === null) return { ok: false, reason: null };
      return moved(await then(picked.data));
    } finally {
      this.#picking = false;
    }
  }

  async #call<T>(run: () => Promise<Reply<T>>): Promise<Reply<T>> {
    try {
      return await run();
    } catch (e) {
      return { status: 'error', error: { message: e instanceof Error ? e.message : String(e) } };
    }
  }
}

function moved(reply: Reply<unknown>): Moved {
  return reply.status === 'ok' ? DONE : { ok: false, reason: reply.error.message };
}
