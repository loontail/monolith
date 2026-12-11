// The pages of a repository on its host. A pull request's page on
// its remote's host opens in Monolith's browser; every other one through the link dialog.

import type { HostKind, RemoteView } from './api';

const COMMIT: Readonly<Record<HostKind, string>> = {
  github: 'commit',
  gitlab: '-/commit',
};

/**
 * `url` is an https page of the remote's host (`name` or `name:port`), with nobody's name in it: it may
 * open in Monolith's browser.
 */
export function pageOnHost(url: string, remote: Pick<RemoteView, 'host'>): boolean {
  let page: URL;
  try {
    page = new URL(url);
  } catch {
    return false;
  }
  const name = (remote.host ?? '').replace(/:\d+$/u, '').toLowerCase();
  return (
    page.protocol === 'https:' &&
    page.username === '' &&
    page.password === '' &&
    name !== '' &&
    page.hostname.toLowerCase() === name
  );
}

/** A branch's name in a path: each part encoded, the slashes kept. */
const pathOf = (branch: string) => branch.split('/').map(encodeURIComponent).join('/');

/**
 * The host's page that starts a pull (merge) request from a branch it has; null where the host's
 * page for that is not known.
 */
export function newPullUrl(remote: RemoteView, branch: string): string | null {
  if (!remote.web) return null;
  const name = encodeURIComponent(branch);
  switch (remote.kind) {
    case 'github':
      return `${remote.web}/compare/${pathOf(branch)}?expand=1`;
    case 'gitlab':
      return `${remote.web}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${name}`;
    default:
      return null;
  }
}

const TREE: Readonly<Record<HostKind, string>> = {
  github: 'tree',
  gitlab: '-/tree',
};

/** The page of a branch the host has; null where the host has none that is known. */
export function branchUrl(remote: RemoteView, branch: string): string | null {
  const part = remote.kind ? TREE[remote.kind] : undefined;
  return remote.web && part ? `${remote.web}/${part}/${pathOf(branch)}` : null;
}

/** The page of a commit; null where the host has none that is known. */
export function commitUrl(remote: RemoteView, id: string): string | null {
  const part = remote.kind ? COMMIT[remote.kind] : undefined;
  return remote.web && part ? `${remote.web}/${part}/${id}` : null;
}
