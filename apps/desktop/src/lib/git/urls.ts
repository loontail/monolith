// The pages of a repository on its host (docs/design/redesign/git.md 5.1). Every one is opened through
// the link dialog.

import type { HostKind, RemoteView } from './api';

const COMMIT: Readonly<Partial<Record<HostKind, string>>> = {
  github: 'commit',
  gitlab: '-/commit',
  bitbucket: 'commits',
  gitea: 'commit',
  azureDevops: 'commit',
};

/** The page of a commit; null where the host has none that is known. */
export function commitUrl(remote: RemoteView, id: string): string | null {
  const part = remote.kind ? COMMIT[remote.kind] : undefined;
  return remote.web && part ? `${remote.web}/${part}/${id}` : null;
}
