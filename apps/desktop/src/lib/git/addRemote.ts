// Add a remote's words for what it lists: where the list comes from, how an address and a
// repository are told apart and found, and the name a new remote gets. The state of the dialog is
// `AddRemote` (addRemote.svelte.ts).

import type { HostedRepoView, HostRepos, RemoteHostView } from './api';
import { validName } from './names';

/** Where the list comes from: every host, one host (and one of its owners), or a typed address. */
export type Source =
  | { readonly kind: 'all' }
  | { readonly kind: 'host'; readonly hostId: string; readonly owner: string | null }
  | { readonly kind: 'address' };

/** What a host said, or is saying. */
export type HostList =
  | { readonly state: 'loading' }
  | { readonly state: 'ok'; readonly data: HostRepos }
  | { readonly state: 'failed'; readonly code: string; readonly message: string };

/** A repository of a host, as the list shows it. */
export interface Listed {
  readonly key: string;
  readonly host: RemoteHostView;
  readonly repo: HostedRepoView;
}

/** `owner/name`. */
export const fullName = (repo: Pick<HostedRepoView, 'owner' | 'name'>): string =>
  `${repo.owner}/${repo.name}`;

/** The key of a repository of a host in the list. */
export const keyOf = (hostId: string, repo: Pick<HostedRepoView, 'owner' | 'name'>): string =>
  `${hostId}:${fullName(repo).toLowerCase()}`;

/**
 * An address as remotes are compared: its host and path, lower case, without a scheme, a user, a
 * port, `.git` or a slash at the end; `git@h:o/r.git` and `https://u@h/o/r` are both `h/o/r`.
 */
export function addressKey(address: string): string {
  const text = address.trim();
  let host: string;
  let path: string;
  if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(text)) {
    try {
      const url = new URL(text);
      host = url.hostname;
      path = url.pathname;
    } catch {
      return text.toLowerCase();
    }
  } else {
    const scp = /^(?:[^@/\s]+@)?([^/:\s]+):(.+)$/u.exec(text);
    if (!scp) return text.toLowerCase();
    host = scp[1] ?? '';
    path = scp[2] ?? '';
  }
  const tidy = path.replace(/^\/+|\/+$/gu, '').replace(/\.git$/iu, '');
  return `${host.toLowerCase()}/${tidy.toLowerCase()}`;
}

/** Why a remote got the name it got: the hint beside the field. */
export type NameWhy = 'parent' | 'parentTaken' | 'owner' | null;

/** A remote's name made of an owner's: its last part, as git takes names. */
function ownerName(owner: string): string {
  const last = owner.split('/').at(-1) ?? '';
  const plain = last.replace(/[^A-Za-z0-9._-]/gu, '-').replace(/^[.-]+|[.-]+$/gu, '');
  return validName(plain) ? plain : 'remote';
}

/**
 * The name a new remote gets: `upstream` for the repository a remote was forked from, `origin`
 * while there is none, else the owner's name (with a number while that is taken too).
 */
export function suggestName(
  taken: readonly string[],
  owner: string | null,
  parent: boolean,
): { name: string; why: NameWhy } {
  const free = (name: string) => !taken.includes(name);
  if (parent && free('upstream')) return { name: 'upstream', why: free('origin') ? 'parent' : 'parentTaken' };
  if (free('origin')) return { name: 'origin', why: null };
  const base = owner ? ownerName(owner) : 'remote';
  let name = base;
  for (let n = 2; !free(name); n++) name = `${base}-${n}`;
  return { name, why: 'owner' };
}

/**
 * The name to offer for a new repository where the host has `name`: its number one up
 * (`atlas-2` after `atlas`, `atlas-3` after `atlas-2`), within the 100 characters the hosts take.
 */
export function freeName(name: string): string {
  const numbered = /^(.*)-(\d{1,4})$/u.exec(name);
  const [base, next] = numbered ? [numbered[1] ?? name, Number(numbered[2]) + 1] : [name, 2];
  const end = `-${next}`;
  return `${base.slice(0, 100 - end.length)}${end}`;
}

/** The repository matches what is typed: every word of it is in its owner, name or description. */
export function matches(repo: HostedRepoView, text: string): boolean {
  const words = text.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return true;
  const hay = `${fullName(repo)} ${repo.description}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** The address a remote of `repo` gets: SSH where asked and there is one, else https. */
export function addressOf(repo: HostedRepoView, ssh: boolean): string | null {
  return (ssh ? (repo.ssh ?? repo.https) : (repo.https ?? repo.ssh)) ?? null;
}
