// The repositories of each project with who commits in them (Settings › Projects, the card "Git
// profile"; docs/design/redesign/git-profiles.md 2.5, 6.16). Read when a project's page shows it, and
// again when the core says that the profiles or one of the project's repositories changed. A pick goes
// through the Git profiles store, so it is the same state as a pick at the commit button.

import { SvelteMap } from 'svelte/reactivity';
import type { RepoKind } from '$lib/ipc/bindings';
import type { CommandError, GitProfilesChanged, ProjectRepo, RepoIdentity } from './contract';
import { failure, type GitProfilesPort } from './port';
import type { RepoLike } from './store.svelte';

/** A repository of the list, in the shape the Git profiles store reads who commits in it. */
export interface ListedRepo extends RepoLike {
  readonly name: string;
  /** Below the project's folder ('' for the folder itself). */
  readonly rel: string;
  readonly kind: RepoKind;
  /** Why git cannot read it. */
  readonly error: CommandError | null;
}

export type ProjectRepos =
  | { readonly state: 'loading' }
  | { readonly state: 'failed'; readonly error: CommandError }
  | { readonly state: 'ready'; readonly repos: readonly ListedRepo[] };

const LOADING: ProjectRepos = Object.freeze({ state: 'loading' });

/** One read of the list: each repository is a new object, so what was read wins over an older pick. */
function listed(repo: ProjectRepo): ListedRepo {
  const identity: RepoIdentity | null = repo.identity;
  return {
    id: repo.id,
    name: repo.name,
    rel: repo.rel,
    kind: repo.kind,
    error: repo.error,
    view: { identity },
    detail: identity ? { identity } : null,
  };
}

export class ProjectReposStore {
  readonly #known = new SvelteMap<string, ProjectRepos>();
  /** The last read of each project: an earlier answer that comes later is no news. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
  readonly #reads = new Map<string, number>();
  readonly #port: () => GitProfilesPort;
  /** The port whose changes are followed. */
  #from: GitProfilesPort | null = null;

  constructor(port: () => GitProfilesPort) {
    this.#port = port;
  }

  of(projectId: string): ProjectRepos {
    return this.#known.get(projectId) ?? LOADING;
  }

  /**
   * Reads a project's repositories. While it reads again the list that is shown stays; a failure
   * replaces it, so the page says why.
   */
  async load(projectId: string): Promise<void> {
    this.#follow();
    const read = (this.#reads.get(projectId) ?? 0) + 1;
    this.#reads.set(projectId, read);
    if (!this.#known.has(projectId)) this.#known.set(projectId, LOADING);
    let answer: Awaited<ReturnType<GitProfilesPort['projectRepos']>>;
    try {
      answer = await this.#port().projectRepos(projectId);
    } catch (e) {
      answer = { status: 'error', error: failure(e) };
    }
    if (this.#reads.get(projectId) !== read) return;
    this.#known.set(
      projectId,
      answer.status === 'ok'
        ? { state: 'ready', repos: answer.data.filter((r) => r.kind !== 'worktree').map(listed) }
        : { state: 'failed', error: answer.error },
    );
  }

  /** "Try again": the list is looked for anew. */
  retry(projectId: string): Promise<void> {
    this.#known.set(projectId, LOADING);
    return this.load(projectId);
  }

  /** The core's word that profiles or repositories changed: the lists they touch are read again. */
  #changed(change: GitProfilesChanged): void {
    for (const [projectId, known] of this.#known) {
      const touched =
        change.profiles ||
        (known.state === 'ready' && known.repos.some((repo) => change.repos.includes(repo.id)));
      if (touched) void this.load(projectId);
    }
  }

  #follow(): void {
    const port = this.#port();
    if (port === this.#from) return;
    this.#from = port;
    this.#known.clear();
    void port.listen((change) => {
      if (this.#port() === port) this.#changed(change);
    });
  }
}
