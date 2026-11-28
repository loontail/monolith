// What the side bar keeps of each project (app/project_meta.rs): the look the user picked for its
// tile, its place among the pinned projects and its pinned chats. Read once the lists are; every
// change is the user's click, and what the core keeps comes back. A change that fails says so as a
// notice and leaves what was.

import type { Api, ProjectId, ProjectItem, ProjectMeta } from '$lib/ipc/client';
import { projectLook, type ProjectLook, type StoredLook } from '$lib/projects/look';
import type { SessionId } from '$lib/runtime/types';

export type ProjectMetaApi = Pick<
  Api,
  'projectMetas' | 'projectSetLook' | 'projectSetPins' | 'projectPinChats'
>;

type Result<T> = { status: 'ok'; data: T } | { status: 'error'; error: { message: string } };

const NONE: ProjectMeta = { look: null, pin: null, chats: [] };

export class ProjectMetaStore {
  #metas = $state.raw<Readonly<Record<ProjectId, ProjectMeta>>>({});
  /** Read at least once. */
  loaded = $state(false);
  /** The project whose look the dialog shows (`name`: its name takes the caret first); null: none. */
  editing = $state<{ id: ProjectId; name: boolean } | null>(null);

  readonly #api: ProjectMetaApi;
  readonly #failed: (message: string) => void;

  constructor(api: ProjectMetaApi, failed: (message: string) => void = () => {}) {
    this.#api = api;
    this.#failed = failed;
  }

  /** What is kept of a project; nothing is kept of most. */
  of(id: ProjectId): ProjectMeta {
    return this.#metas[id] ?? NONE;
  }

  /** How a project is drawn. */
  look(project: Pick<ProjectItem, 'id' | 'name' | 'path'>): ProjectLook {
    return projectLook(project, this.of(project.id).look);
  }

  /** The pinned projects, in their order, of those there are. */
  pinned(projects: readonly ProjectItem[]): ProjectItem[] {
    return projects
      .filter((p) => this.of(p.id).pin !== null)
      .sort((a, b) => (this.of(a.id).pin ?? 0) - (this.of(b.id).pin ?? 0));
  }

  isPinned(id: ProjectId): boolean {
    return this.of(id).pin !== null;
  }

  /** The pinned chats of a project. */
  pinnedChats(id: ProjectId): readonly SessionId[] {
    return this.of(id).chats;
  }

  async load(): Promise<void> {
    const read = await this.#run(() => this.#api.projectMetas(), false);
    if (read) this.#metas = read;
    this.loaded = true;
  }

  /** The user's look for a project, or null for the made one; false when the core refused it. */
  async setLook(id: ProjectId, look: StoredLook | null): Promise<boolean> {
    const kept = await this.#run(() => this.#api.projectSetLook(id, look));
    if (kept) this.#put(id, kept);
    return kept !== null;
  }

  /** Pins a project at the end of the pinned ones, or unpins it. */
  async pin(projects: readonly ProjectItem[], id: ProjectId, on: boolean): Promise<void> {
    const order = this.pinned(projects)
      .map((p) => p.id)
      .filter((p) => p !== id);
    await this.#pins(on ? [...order, id] : order);
  }

  /** Moves a pinned project to `to` among the pinned ones. */
  async movePin(projects: readonly ProjectItem[], id: ProjectId, to: number): Promise<void> {
    const order = this.pinned(projects).map((p) => p.id);
    const from = order.indexOf(id);
    if (from < 0 || from === to) return;
    order.splice(from, 1);
    order.splice(Math.max(0, Math.min(to, order.length)), 0, id);
    await this.#pins(order);
  }

  /** Pins a chat at the end of its project's pinned ones, or unpins it. */
  async pinChat(projectId: ProjectId, chatId: SessionId, on: boolean): Promise<void> {
    const order = this.pinnedChats(projectId).filter((c) => c !== chatId);
    const next = on ? [...order, chatId] : order;
    const kept = await this.#run(() => this.#api.projectPinChats(projectId, next));
    if (kept) this.#put(projectId, kept);
  }

  async #pins(order: readonly ProjectId[]): Promise<void> {
    const all = await this.#run(() => this.#api.projectSetPins([...order]));
    if (all) this.#metas = all;
  }

  #put(id: ProjectId, meta: ProjectMeta): void {
    const rest = Object.fromEntries(Object.entries(this.#metas).filter(([key]) => key !== id));
    const empty = meta.look === null && meta.pin === null && meta.chats.length === 0;
    this.#metas = empty ? rest : { ...rest, [id]: meta };
  }

  /** Runs a call: its data, or null after saying why (`loud`). */
  async #run<T>(call: () => Promise<Result<T>>, loud = true): Promise<T | null> {
    try {
      const result = await call();
      if (result.status === 'ok') return result.data;
      if (loud) this.#failed(result.error.message);
    } catch (e) {
      if (loud) this.#failed(e instanceof Error ? e.message : String(e));
    }
    return null;
  }
}
