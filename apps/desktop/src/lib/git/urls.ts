// The pages of a repository on its host (docs/design/redesign/git.md 5.1, 6.13). A pull request's page on
// its remote's host opens in Monolith's browser; every other one through the link dialog.

import type { HostKind, RemoteView } from './api';

const COMMIT: Readonly<Partial<Record<HostKind, string>>> = {
  github: 'commit',
  gitlab: '-/commit',
  bitbucket: 'commits',
  gitea: 'commit',
  azureDevops: 'commit',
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

/** The page of a commit; null where the host has none that is known. */
export function commitUrl(remote: RemoteView, id: string): string | null {
  const part = remote.kind ? COMMIT[remote.kind] : undefined;
  return remote.web && part ? `${remote.web}/${part}/${id}` : null;
}
