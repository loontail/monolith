// Add a remote: the hosts of the repository's Git profile, what each of their sign-ins reaches,
// and the repository its remote was forked from. Clone a repository lists the same of a profile it
// names, before there is a repository (no fork's parent then). The hosts' lists are asked for when
// the dialog opens and kept by the core for two minutes; a host whose list was cut is searched for
// what the user types once typing rests (`typed`), or again on a click. These are queries of the
// hosts' interfaces: nothing here adds, makes, pushes or runs Git; the dialog's buttons run the
// operations. A list read again (Refresh) stays as it was until its new answer.

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { gitApi, type ForkParent, type GitApi, type RemoteHosts, type RemoteHostView } from './api';
import { fullName, keyOf, matches, type HostList, type Listed, type Source } from './addRemote';
import { errorOf } from './errors';

/** Whose hosts: a repository's Git profile (Add a remote), or a profile itself (Clone). */
export type HostsOf = { readonly repo: string } | { readonly profile: string };

/** How long typing rests before a cut list is searched on its host, ms. */
export const SEARCH_DELAY_MS = 400;
/** The longest text a host is searched for (the core refuses more). */
const MAX_SEARCH = 100;

/** A refusal or a failure as a host's list says it. */
function failed(e: { code?: string | null; kind: string; message: string }): HostList {
  return { state: 'failed', code: e.code ?? e.kind, message: e.message };
}

export class AddRemote {
  readonly #api: GitApi;
  readonly #whose: HostsOf;
  /** The hosts of the profile; null until the core said them. */
  hosts = $state.raw<RemoteHosts | null>(null);
  hostsFailed = $state<string | null>(null);
  /** Each host's list, by its id. */
  readonly lists = new SvelteMap<string, HostList>();
  /** What a search on a host found, by its id. */
  readonly searches = new SvelteMap<string, { readonly text: string; readonly list: HostList }>();
  parent = $state.raw<ForkParent | null>(null);
  #ended = false;
  /** What was typed last, for a list that comes after it. */
  #typed: { readonly source: Source; readonly text: string } | null = null;
  #rest: ReturnType<typeof setTimeout> | null = null;

  /** `of`: a repository's id, or whose hosts. */
  constructor(of: string | HostsOf, api: GitApi = gitApi) {
    this.#whose = typeof of === 'string' ? { repo: of } : of;
    this.#api = api;
  }

  /** The profile named, where it is no repository's. */
  get profileId(): string | null {
    return 'profile' in this.#whose ? this.#whose.profile : null;
  }

  /** The dialog opened: its hosts, then each host's list and a repository's parent at once. */
  async open(): Promise<void> {
    const of = this.#whose;
    try {
      const r = await ('repo' in of
        ? this.#api.gitRemoteHosts(of.repo)
        : this.#api.gitProfileHosts(of.profile));
      if (this.#ended) return;
      if (r.status === 'error') {
        this.hostsFailed = r.error.message;
        return;
      }
      this.hosts = r.data;
    } catch (e) {
      if (!this.#ended) this.hostsFailed = errorOf(e).message;
      return;
    }
    if ('repo' in of) void this.#readParent(of.repo);
    await Promise.all(this.ready.map((h) => this.load(h.hostId)));
  }

  /** It closed: what arrives later is dropped, and nothing more is searched. */
  close(): void {
    this.#ended = true;
    if (this.#rest !== null) clearTimeout(this.#rest);
    this.#rest = null;
  }

  async #readParent(repo: string): Promise<void> {
    try {
      const r = await this.#api.gitRemoteParent(repo);
      if (!this.#ended && r.status === 'ok') this.parent = r.data;
    } catch {
      // No suggestion: the list stays as it is.
    }
  }

  /** The hosts whose list is read again: the one they had shows meanwhile. */
  readonly #again = new SvelteSet<string>();

  /** Reads a host's list: on opening, or the user's Refresh (`refresh`). */
  async load(hostId: string, refresh = false): Promise<void> {
    if (this.lists.get(hostId)?.state === 'ok') this.#again.add(hostId);
    else this.lists.set(hostId, { state: 'loading' });
    let list: HostList;
    try {
      const of = this.#whose;
      const r = await ('repo' in of
        ? this.#api.gitRemoteRepos(of.repo, hostId, refresh)
        : this.#api.gitProfileRepos(of.profile, hostId, refresh));
      list = r.status === 'ok' ? { state: 'ok', data: r.data } : failed(r.error);
    } catch (e) {
      list = failed(errorOf(e));
    }
    this.#again.delete(hostId);
    if (this.#ended) return;
    this.lists.set(hostId, list);
    // A cut list that came after the typing is searched for it too.
    const typed = this.#typed;
    if (list.state === 'ok' && list.data.truncated && typed) this.typed(typed.source, typed.text);
  }

  /** The search field holds `text`: once typing rests, each host of `source` whose list was cut is
   * searched for it, unless it was already. */
  typed(source: Source, text: string): void {
    if (this.#rest !== null) clearTimeout(this.#rest);
    this.#rest = null;
    const words = text.trim();
    this.#typed = words === '' ? null : { source, text: words };
    if (this.#ended || words === '' || [...words].length > MAX_SEARCH || /\p{Cc}/u.test(words)) return;
    this.#rest = setTimeout(() => {
      this.#rest = null;
      for (const host of this.cut(source)) {
        const was = this.searches.get(host.hostId);
        if (was?.text === words && was.list.state !== 'failed') continue;
        void this.search(host.hostId, words);
      }
    }, SEARCH_DELAY_MS);
  }

  /** Searches a host for `text`: as the user types (`typed`), or on the user's click. */
  async search(hostId: string, text: string): Promise<void> {
    this.searches.set(hostId, { text, list: { state: 'loading' } });
    let list: HostList;
    try {
      const of = this.#whose;
      const r = await ('repo' in of
        ? this.#api.gitRemoteSearch(of.repo, hostId, text)
        : this.#api.gitProfileSearch(of.profile, hostId, text));
      list = r.status === 'ok' ? { state: 'ok', data: r.data } : failed(r.error);
    } catch (e) {
      list = failed(errorOf(e));
    }
    if (!this.#ended) this.searches.set(hostId, { text, list });
  }

  /** The hosts whose repositories can be listed. */
  get ready(): RemoteHostView[] {
    return (this.hosts?.hosts ?? []).filter((h) => h.access === 'ready');
  }

  host(hostId: string): RemoteHostView | undefined {
    return this.hosts?.hosts.find((h) => h.hostId === hostId);
  }

  /** The account's picture: as the list brought it, else as this run kept it. */
  picture(host: RemoteHostView): string | null {
    const list = this.lists.get(host.hostId);
    return (list?.state === 'ok' ? list.data.picture : null) ?? host.picture;
  }

  /** Who may own a new repository on a host, the account first. */
  owners(host: RemoteHostView): string[] {
    const list = this.lists.get(host.hostId);
    if (list?.state === 'ok' && list.data.owners.length > 0) return list.data.owners;
    return host.login ? [host.login] : [];
  }

  /** What a host's list holds, with what a search there found for `text`. */
  #of(host: RemoteHostView, text: string): Listed[] {
    const list = this.lists.get(host.hostId);
    const repos = list?.state === 'ok' ? [...list.data.repos] : [];
    const found = this.searches.get(host.hostId);
    if (found && found.text === text.trim() && found.list.state === 'ok') {
      const known = repos.map((r) => fullName(r).toLowerCase());
      repos.push(...found.list.data.repos.filter((r) => !known.includes(fullName(r).toLowerCase())));
    }
    return repos.map((repo) => ({ key: keyOf(host.hostId, repo), host, repo }));
  }

  /** Every listed repository of the ready hosts, the one that changed last first. */
  all(text = ''): Listed[] {
    return this.ready.flatMap((h) => this.#of(h, text)).sort((a, b) => b.repo.pushed - a.repo.pushed);
  }

  /** What `source` lists, matching `text`. */
  shown(source: Source, text: string): Listed[] {
    let from: Listed[] = [];
    if (source.kind === 'host') {
      const host = this.host(source.hostId);
      from = host ? this.#of(host, text) : [];
      if (source.owner !== null) {
        const owner = source.owner.toLowerCase();
        from = from.filter((l) => l.repo.owner.toLowerCase() === owner);
      }
    } else if (source.kind === 'all') {
      from = this.all(text);
    }
    return from.filter((l) => matches(l.repo, text));
  }

  /** How many repositories each owner of a host has in its list, by the owner in lower case. */
  counts(hostId: string): Readonly<Record<string, number>> {
    const list = this.lists.get(hostId);
    const out: Record<string, number> = {};
    if (list?.state !== 'ok') return out;
    for (const r of list.data.repos) {
      const owner = r.owner.toLowerCase();
      out[owner] = (out[owner] ?? 0) + 1;
    }
    return out;
  }

  /** The repository a remote was forked from, as the list shows it, where `source` shows it. */
  suggested(source: Source, text: string): Listed | null {
    const parent = this.parent;
    if (!parent || source.kind === 'address') return null;
    const host = this.host(parent.hostId);
    if (!host) return null;
    if (source.kind === 'host') {
      if (source.hostId !== parent.hostId) return null;
      if (source.owner !== null && source.owner.toLowerCase() !== parent.repo.owner.toLowerCase())
        return null;
    }
    if (!matches(parent.repo, text)) return null;
    return { key: keyOf(host.hostId, parent.repo), host, repo: parent.repo };
  }

  /** The hosts `source` would list but cannot: their sign-in ended, or their list failed. */
  skipped(source: Source): { host: RemoteHostView; list: HostList | null }[] {
    const hosts = this.hosts?.hosts ?? [];
    const of = source.kind === 'host' ? hosts.filter((h) => h.hostId === source.hostId) : hosts;
    return of
      .filter((h) => h.access === 'signedOut' || this.lists.get(h.hostId)?.state === 'failed')
      .map((host) => ({ host, list: this.lists.get(host.hostId) ?? null }));
  }

  /** The ready hosts of `source`. */
  #readyOf(source: Source): RemoteHostView[] {
    return source.kind === 'host' ? this.ready.filter((h) => h.hostId === source.hostId) : this.ready;
  }

  /** The hosts of `source` that are still reading. */
  reading(source: Source): RemoteHostView[] {
    return this.#readyOf(source).filter(
      (h) => this.lists.get(h.hostId)?.state === 'loading' || this.#again.has(h.hostId),
    );
  }

  /** The hosts of `source` whose list was cut: a search there finds the rest. */
  cut(source: Source): RemoteHostView[] {
    return this.#readyOf(source).filter((h) => {
      const list = this.lists.get(h.hostId);
      return list?.state === 'ok' && list.data.truncated;
    });
  }
}
