// Project actions shared by the sidebar, the home screen, Settings and the palette. Each
// reports its outcome as a notice; the project list itself lives in AppStore.

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { Api, IpcError, ProjectId, ProjectItem } from '$lib/ipc/client';
import type { NoticeStore } from './notices.svelte';

export type ProjectApi = Pick<
  Api,
  'pickFolder' | 'projectAdd' | 'projectRename' | 'projectRemove' | 'projectReveal'
>;

export interface ProjectList {
  readonly projects: readonly ProjectItem[];
  reloadProjects(): Promise<void>;
}

type Translate = (key: MessageKey, params?: Params) => string;

type Result<T> = { status: 'ok'; data: T } | { status: 'error'; error: IpcError };

export class ProjectActions {
  /** A folder picker or an add is in flight. */
  busy = $state(false);
  /** The project being renamed or removed (their own place asks). */
  renaming = $state<ProjectId | null>(null);
  removing = $state<ProjectId | null>(null);

  readonly #api: ProjectApi;
  readonly #list: ProjectList;
  readonly #notices: NoticeStore;
  readonly #t: Translate;

  constructor(api: ProjectApi, list: ProjectList, notices: NoticeStore, t: Translate) {
    this.#api = api;
    this.#list = list;
    this.#notices = notices;
    this.#t = t;
  }

  /** Shows the native folder picker and adds the chosen folder. */
  async addFromPicker(): Promise<ProjectItem | null> {
    if (this.busy) return null;
    this.busy = true;
    try {
      const picked = await this.#call(() => this.#api.pickFolder(), 'project.error.picker');
      if (!picked) return null;
      return await this.#add(picked);
    } finally {
      this.busy = false;
    }
  }

  async #add(path: string): Promise<ProjectItem | null> {
    const known = this.#list.projects.map((p) => p.id);
    const added = await this.#call(() => this.#api.projectAdd(path), 'project.error.add');
    if (!added) return null;
    await this.#list.reloadProjects();
    if (known.includes(added.id))
      this.#notices.push('info', this.#t('project.alreadyAdded', { name: added.name }));
    return added;
  }

  async rename(id: ProjectId, name: string): Promise<boolean> {
    const renamed = await this.#call(() => this.#api.projectRename(id, name), 'project.error.rename');
    if (!renamed) return false;
    await this.#list.reloadProjects();
    return true;
  }

  async remove(id: ProjectId): Promise<boolean> {
    const name = this.#list.projects.find((p) => p.id === id)?.name ?? '';
    const result = await this.#invoke(() => this.#api.projectRemove(id));
    if (result.status === 'error') {
      const key: MessageKey = result.error.kind === 'inUse' ? 'project.error.inUse' : 'project.error.remove';
      this.#notices.push('error', this.#t(key, { name, message: result.error.message }));
      return false;
    }
    await this.#list.reloadProjects();
    return true;
  }

  async reveal(id: ProjectId): Promise<boolean> {
    return (await this.#call(() => this.#api.projectReveal(id), 'project.error.reveal')) !== undefined;
  }

  /** Runs a command; on failure shows `errorKey` and returns undefined. */
  async #call<T>(run: () => Promise<Result<T>>, errorKey: MessageKey): Promise<T | undefined> {
    const result = await this.#invoke(run);
    if (result.status === 'error') {
      this.#notices.push('error', this.#t(errorKey, { message: result.error.message }));
      return undefined;
    }
    return result.data;
  }

  async #invoke<T>(run: () => Promise<Result<T>>): Promise<Result<T>> {
    try {
      return await run();
    } catch (e) {
      return {
        status: 'error',
        error: { kind: 'platform', message: e instanceof Error ? e.message : String(e) },
      };
    }
  }
}
