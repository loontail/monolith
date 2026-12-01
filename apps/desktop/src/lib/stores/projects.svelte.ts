// Project actions shared by the sidebar, the home screen, Settings and Search. Each reports its
// outcome as a notice; a removal, a new folder and a clone say what is wrong in their own dialogs.
// The project list itself lives in AppStore.

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { Api, ProjectPlace, ProjectId, ProjectItem } from '$lib/ipc/client';
import type { NoticeStore } from './notices.svelte';

export type ProjectApi = Pick<
  Api,
  | 'pickFolder'
  | 'projectAdd'
  | 'projectCreate'
  | 'projectPlace'
  | 'projectRename'
  | 'projectRemove'
  | 'projectDiscard'
  | 'projectRunning'
  | 'projectReveal'
>;

/**
 * A dialog that makes a project (the project switcher's New folder… and Clone a repository…);
 * `near`: the project in whose folder's parent it starts.
 */
export interface Making {
  readonly kind: 'folder' | 'clone';
  readonly near: ProjectId | null;
}

/** Why a project was not removed: chats of it run (the core's notion), or another reason. */
export type NotRemoved = { readonly running: true } | { readonly running: false; readonly reason: string };

export interface ProjectList {
  readonly projects: readonly ProjectItem[];
  reloadProjects(): Promise<void>;
  reloadSessions(): Promise<void>;
}

type Translate = (key: MessageKey, params?: Params) => string;

type Result<T> =
  { status: 'ok'; data: T } | { status: 'error'; error: { message: string; code?: string | null } };

export class ProjectActions {
  /** A folder picker or an add is in flight. */
  busy = $state(false);
  /** The project being renamed in the side bar. */
  renaming = $state<ProjectId | null>(null);
  /** The project whose removal is asked about (RemoveProjectDialog). */
  removing = $state<ProjectId | null>(null);
  /** The dialog that makes a project, open. */
  making = $state<Making | null>(null);
  /** The project just added whose card asks for its name, look and defaults (AddedProjectDialog). */
  added = $state<ProjectId | null>(null);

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

  /**
   * Shows the native folder picker and adds the chosen folder (`quiet`: one that is there is shown;
   * `card`: a new one's card follows, where it is named and given its look).
   */
  async addFromPicker(quiet = false, card = false): Promise<ProjectItem | null> {
    if (this.busy) return null;
    this.busy = true;
    try {
      const picked = await this.#call(() => this.#api.pickFolder(), 'project.error.picker');
      if (!picked) return null;
      return await this.#add(picked, quiet, card);
    } finally {
      this.busy = false;
    }
  }

  async #add(path: string, quiet: boolean, card: boolean): Promise<ProjectItem | null> {
    const known = this.#list.projects.map((p) => p.id);
    const added = await this.#call(() => this.#api.projectAdd(path), 'project.error.add');
    if (!added) return null;
    await this.#list.reloadProjects();
    if (known.includes(added.id)) {
      if (!quiet) this.#notices.push('info', this.#t('project.alreadyAdded', { name: added.name }));
    } else if (card) this.added = added.id;
    return added;
  }

  /** The native folder picker for the folder a new project goes in: its path, or null. */
  async pickPlace(): Promise<string | null> {
    if (this.busy) return null;
    this.busy = true;
    try {
      return (await this.#call(() => this.#api.pickFolder(), 'project.error.picker')) ?? null;
    } finally {
      this.busy = false;
    }
  }

  /**
   * Makes the folder `name` in `parent` and adds it: the project, or why not (its dialog says it).
   * With `empty` (a clone) an empty folder of that name is added as it is; `known`: it was a
   * project already, which a failed clone's Cancel leaves alone.
   */
  async create(
    parent: string,
    name: string,
    empty = false,
  ): Promise<{ project: ProjectItem; known: boolean } | { error: string }> {
    const before = this.#list.projects.map((p) => p.id);
    const result = await this.#invoke(() => this.#api.projectCreate(parent, name, empty));
    if (result.status === 'error') return { error: result.error.message };
    await this.#list.reloadProjects();
    return { project: result.data, known: before.includes(result.data.id) };
  }

  /** What stands where `create` would put the folder `name` in `parent`, or why that is not known. */
  async place(parent: string, name: string): Promise<ProjectPlace | { error: string }> {
    const result = await this.#invoke(() => this.#api.projectPlace(parent, name));
    return result.status === 'error' ? { error: result.error.message } : result.data;
  }

  /** Null, or why it was not renamed (`quiet`: where it was asked for says it). */
  async rename(id: ProjectId, name: string, quiet = false): Promise<string | null> {
    const result = await this.#invoke(() => this.#api.projectRename(id, name));
    if (result.status === 'error') {
      const { message } = result.error;
      if (!quiet) this.#notices.push('error', this.#t('project.error.rename', { message }));
      return message;
    }
    await this.#list.reloadProjects();
    return null;
  }

  /**
   * Removes a project, with its chats when the dialog said so: null, or why it was not. What is
   * left of its chats in the lists goes with it.
   */
  async remove(id: ProjectId, withChats: boolean): Promise<NotRemoved | null> {
    const result = await this.#invoke(() => this.#api.projectRemove(id, withChats));
    if (result.status === 'error')
      return result.error.code === 'chatsRunning'
        ? { running: true }
        : { running: false, reason: result.error.message };
    await this.#list.reloadProjects();
    if (withChats) await this.#list.reloadSessions();
    return null;
  }

  /**
   * Takes back a project made for a clone that failed: removed, and its folder deleted when the
   * core made it and nothing is in it. Null, or why not.
   */
  async discard(id: ProjectId): Promise<string | null> {
    const result = await this.#invoke(() => this.#api.projectDiscard(id));
    await this.#list.reloadProjects();
    return result.status === 'error' ? result.error.message : null;
  }

  /** How many of its chats run, as its removal has it; null: it could not be read. */
  async running(id: ProjectId): Promise<number | null> {
    const result = await this.#invoke(() => this.#api.projectRunning(id));
    return result.status === 'ok' ? result.data : null;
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
        error: { message: e instanceof Error ? e.message : String(e) },
      };
    }
  }
}
