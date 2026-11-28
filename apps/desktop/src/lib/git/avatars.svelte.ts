// The pictures of the graph's authors from a repository's connected host (`gitAvatars`). The rows
// that are drawn ask for their authors; those of a moment are asked about together, each address
// once a run per repository, again only when a Git profile's hosts change (one was connected). Until
// a picture comes, and for an author the host has none of, the graph draws their letters.

import { SvelteMap } from 'svelte/reactivity';
import { gitProfiles } from '$lib/git-profiles';
import { gitApi, type AvatarAsk, type GitApi } from './api';

/** The rows drawn within this long are asked about together. */
export const GATHER_MS = 120;
/** Authors one question asks about. */
export const MOST = 50;

export interface AvatarDeps {
  api: () => Pick<GitApi, 'gitAvatars'>;
  /** Changes when a host is connected, signed out of or changed; null until the profiles are read. */
  hosts: () => string | null;
}

const keyOf = (repo: string, email: string) => `${repo}\n${email.trim().toLowerCase()}`;

/** The profiles' hosts as they stand. */
const hostsNow = () =>
  gitProfiles.loaded
    ? gitProfiles.profiles
        .flatMap((p) => p.hosts.map((h) => `${h.id}:${h.state}:${h.api}`))
        .sort()
        .join(' ')
    : null;

export class Avatars {
  /** By repository and address. */
  readonly #faces = new SvelteMap<string, string>();
  /** Asked about, or to be: not asked again. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
  readonly #asked = new Set<string>();
  /** By repository: the authors to ask about, by address, each with one of their commits. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
  readonly #waiting = new Map<string, Map<string, string>>();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #hosts: string | null = null;
  readonly #deps: AvatarDeps;

  constructor(deps: Partial<AvatarDeps> = {}) {
    this.#deps = { api: deps.api ?? (() => gitApi), hosts: deps.hosts ?? hostsNow };
  }

  /** An author's picture, once it came. */
  of(repo: string, email: string): string | null {
    return this.#faces.get(keyOf(repo, email)) ?? null;
  }

  /** The author of a row that is drawn, by one of their commits: asked about a moment later. */
  want(repo: string, email: string, commit: string): void {
    const hosts = this.#deps.hosts();
    if (hosts !== null && hosts !== this.#hosts) {
      // A host was connected or changed: who had no picture is asked about again.
      if (this.#hosts !== null) this.#asked.clear();
      this.#hosts = hosts;
    }
    if (!email.includes('@')) return;
    const key = keyOf(repo, email);
    if (this.#asked.has(key) || this.#faces.has(key)) return;
    this.#asked.add(key);
    let waiting = this.#waiting.get(repo);
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never shown
    if (!waiting) this.#waiting.set(repo, (waiting = new Map()));
    waiting.set(email, commit);
    if (this.#timer === null) this.#timer = setTimeout(() => void this.#ask(), GATHER_MS);
  }

  async #ask(): Promise<void> {
    this.#timer = null;
    const all = [...this.#waiting];
    this.#waiting.clear();
    for (const [repo, authors] of all) {
      const asks: AvatarAsk[] = [...authors].map(([email, commit]) => ({ email, commit }));
      for (let i = 0; i < asks.length; i += MOST) {
        try {
          const r = await this.#deps.api().gitAvatars(repo, asks.slice(i, i + MOST));
          if (r.status !== 'ok') continue;
          for (const face of r.data) if (face.image) this.#faces.set(keyOf(repo, face.email), face.image);
        } catch {
          // The letters stay.
        }
      }
    }
  }
}

/** The one of the app. */
export const avatars = new Avatars();
