// "Sign in" of the Git area (docs/design/redesign/git.md 2.9, 2.12, 6.11): GP's Connect dialog for the
// repository's profile, with the host of the remote it is about filled in. It only opens the dialog;
// what was refused is the user's to start again.

import { gitProfiles } from '$lib/git-profiles';
import type { Prefill } from '$lib/git-profiles/signin.svelte';
import type { RemoteView } from './api';
import type { RepoState } from './repo.svelte';

/** The remote a repository pushes to: the push target's, the upstream's, else the first. */
export function pushRemote(repo: Pick<RepoState, 'detail'>): RemoteView | undefined {
  const detail = repo.detail;
  const name = detail?.push?.remote ?? detail?.upstream?.remote;
  return detail?.remotes.find((r) => r.name === name) ?? detail?.remotes[0];
}

/**
 * The remote of the pull request list (6.13): the upstream's remote, else `origin`, else the only
 * one.
 */
export function listRemote(repo: Pick<RepoState, 'detail'>): RemoteView | undefined {
  const remotes = repo.detail?.remotes ?? [];
  const upstream = repo.detail?.upstream?.remote;
  return (
    remotes.find((r) => r.name === upstream) ??
    remotes.find((r) => r.name === 'origin') ??
    (remotes.length === 1 ? remotes[0] : undefined)
  );
}

/**
 * Opens the sign-in of `repo`'s profile to the host of `remote`. `how.method`: a sign-in that cannot
 * list pull requests starts on an access token; `how.step`: an unknown SSH host key stops there.
 */
export function signIn(
  repo: RepoState,
  remote: RemoteView | undefined,
  how: Pick<Prefill, 'method' | 'step'> = {},
): void {
  const identity = gitProfiles.identityOf(repo);
  const need = identity?.signIn ?? null;
  const kind = need?.kind ?? remote?.kind ?? undefined;
  // The remote's whole address: Azure DevOps keeps its organization in the path.
  const address =
    need?.address ??
    remote?.pushAddress ??
    remote?.address ??
    identity?.remote?.pushHost ??
    identity?.remote?.host ??
    undefined;
  gitProfiles.signIn(identity?.profileId ?? null, {
    ...(kind ? { kind } : {}),
    ...(address ? { address } : {}),
    ...(need ? { name: need.hostName } : {}),
    repo: repo.id,
    ...how,
  });
}

/** "Connect a host" where no host of the profile can take a new repository (2.9 Publish). */
export function connectHost(repo: RepoState): void {
  gitProfiles.signIn(gitProfiles.identityOf(repo)?.profileId ?? null, {});
}
