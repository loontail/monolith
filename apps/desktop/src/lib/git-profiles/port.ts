// The UI's way to the Git profiles of the core (docs/design/redesign/git-profiles.md 6.17): the
// generated bindings behind a swappable target, so tests and the dev mocks can stand in. Nothing
// here names a folder for the core to open: repositories are the ids the Git view handed out.

import { commands, events } from '$lib/ipc/bindings';
import type {
  CommandError,
  GitProfilesChanged,
  GitProfilesView,
  GitProfileView,
  HostsPort,
  IdentityChanged,
  IdentityChoice,
  ProfilePatch,
  ProfileSaved,
  ProjectRepo,
  RemoveDone,
  RemovePlan,
  RepoIdentity,
  Result,
} from './contract';

export interface GitProfilesPort {
  list(): Promise<Result<GitProfilesView>>;
  create(label: string, authorName: string, authorEmail: string): Promise<Result<GitProfileView>>;
  update(id: string, patch: ProfilePatch): Promise<Result<ProfileSaved>>;
  /** Writes again what is pending. */
  retry(id: string): Promise<Result<ProfileSaved>>;
  removePlan(id: string): Promise<Result<RemovePlan>>;
  /** `signOut`: its own sign-ins go too (only with hosts). */
  remove(id: string, signOut: boolean): Promise<Result<RemoveDone>>;
  identity(repoId: string): Promise<Result<RepoIdentity>>;
  /** The repositories of a project (its worktrees share theirs) with who commits in each. */
  projectRepos(projectId: string): Promise<Result<ProjectRepo[]>>;
  setIdentity(repoId: string, choice: IdentityChoice): Promise<Result<IdentityChanged>>;
  /** `git-profiles-changed`; the answer stops listening. */
  listen(onchange: (change: GitProfilesChanged) => void): Promise<() => void>;
  /** Hosts, sign-ins and keys; null where the core has none of them. */
  readonly hosts: HostsPort | null;
}

/** A failure of the call itself (no core, a broken channel) as a command's refusal. */
export function failure(e: unknown): CommandError {
  return { kind: 'unavailable', code: 'noCore', message: e instanceof Error ? e.message : String(e) };
}

async function call<T>(run: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await run();
  } catch (e) {
    return { status: 'error', error: failure(e) };
  }
}

/** The core's commands. */
export const livePort: GitProfilesPort = {
  list: () => call(() => commands.gitProfilesList()),
  create: (label, authorName, authorEmail) =>
    call(() => commands.gitProfileCreate(label, authorName, authorEmail)),
  update: (id, patch) =>
    call(() =>
      commands.gitProfileUpdate(id, {
        label: patch.label ?? null,
        authorName: patch.authorName ?? null,
        authorEmail: patch.authorEmail ?? null,
      }),
    ),
  retry: (id) => call(() => commands.gitProfileRetry(id)),
  removePlan: (id) => call(() => commands.gitProfileRemovePlan(id)),
  remove: (id, signOut) =>
    signOut
      ? Promise.resolve({
          status: 'error',
          error: { kind: 'refused', code: 'notBuilt', message: 'signing out is not built' },
        })
      : call(() => commands.gitProfileRemove(id)),
  identity: (repoId) => call(() => commands.gitIdentity(repoId)),
  projectRepos: (projectId) => call(() => commands.gitProjectIdentities(projectId)),
  setIdentity: (repoId, choice) => call(() => commands.gitIdentitySet(repoId, choice)),
  listen: async (onchange) => {
    try {
      return await events.gitProfilesChanged.listen((event) => onchange(event.payload));
    } catch {
      // No core: nothing changes.
      return () => {};
    }
  },
  hosts: null,
};

let target: GitProfilesPort = livePort;

/** The port now (read on every call). */
export function gitProfilesPort(): GitProfilesPort {
  return target;
}

/** Replaces where the Git profiles come from (tests, the dev mocks). */
export function useGitProfilesPort(next: GitProfilesPort): void {
  target = next;
}
