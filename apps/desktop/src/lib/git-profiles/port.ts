// The UI's way to the Git profiles of the core: the
// generated bindings behind a swappable target, so tests and the dev mocks can stand in. Nothing
// here names a folder for the core to open: repositories are the ids the Git view handed out.

import { gitChannel } from '$lib/git/api';
import { commands, events, type SignInEvent_Deserialize } from '$lib/ipc/bindings';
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
  SignInEvent,
} from './contract';

export interface GitProfilesPort {
  list(): Promise<Result<GitProfilesView>>;
  create(label: string, authorName: string, authorEmail: string): Promise<Result<GitProfileView>>;
  update(id: string, patch: ProfilePatch): Promise<Result<ProfileSaved>>;
  /**
   * Reads the pictures of the hosts' accounts that are not kept yet (Settings or the picture choice
   * opened); the profiles change when one came.
   */
  readPictures(): Promise<Result<null>>;
  /** Writes again what is pending. */
  retry(id: string): Promise<Result<ProfileSaved>>;
  removePlan(id: string): Promise<Result<RemovePlan>>;
  /** `signOut`: the sign-ins it keeps on its own end too. */
  remove(id: string, signOut: boolean): Promise<Result<RemoveDone>>;
  identity(repoId: string): Promise<Result<RepoIdentity>>;
  /** The repositories of a project (its worktrees share theirs) with who commits in each. */
  projectRepos(projectId: string): Promise<Result<ProjectRepo[]>>;
  setIdentity(repoId: string, choice: IdentityChoice): Promise<Result<IdentityChanged>>;
  /** The profile a clone of `url` into the project gets unless another is picked; null: no profile. */
  cloneProfile(projectId: string, url: string): Promise<Result<string | null>>;
  /** `git-profiles-changed`; the answer stops listening. */
  listen(onchange: (change: GitProfilesChanged) => void): Promise<() => void>;
  /** Hosts, sign-ins and keys. */
  readonly hosts: HostsPort;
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

/** The channel a sign-in's events come on. */
function signInChannel(onEvent: (event: SignInEvent) => void) {
  const channel = gitChannel<SignInEvent_Deserialize>();
  // The core sends every field of a connected host: it is the host as the page lists it.
  channel.onmessage = (event) => onEvent(event as SignInEvent);
  return channel;
}

/** The core's host and key commands. */
const liveHosts: HostsPort = {
  options: (profileId, kind, address) => call(() => commands.gitHostOptions(profileId, kind, address)),
  connect: (profileId, request, onEvent) =>
    call(() => commands.gitHostConnect(profileId, request, signInChannel(onEvent))),
  again: (hostId, request, onEvent) =>
    call(() => commands.gitHostAgain(hostId, request, signInChannel(onEvent))),
  answer: (flowId, answer) => call(() => commands.gitHostFlowAnswer(flowId, answer)),
  cancel: (flowId) => call(() => commands.gitHostFlowCancel(flowId)),
  update: (hostId, patch) => call(() => commands.gitHostUpdate(hostId, patch)),
  check: (hostId) => call(() => commands.gitHostCheck(hostId)),
  disconnectPlan: (hostId) => call(() => commands.gitHostDisconnectPlan(hostId)),
  disconnect: (hostId) => call(() => commands.gitHostDisconnect(hostId)),
  signingKeys: (profileId) => call(() => commands.gitSigningKeys(profileId)),
  setSigning: (profileId, on, keyId) => call(() => commands.gitSigningSet(profileId, on, keyId)),
  sshKeys: () => call(() => commands.gitSshKeys()),
  createSshKey: (name, profileId) => call(() => commands.gitSshKeyCreate(name, profileId)),
  publicKey: (keyId) => call(() => commands.gitSshPublicKey(keyId)),
};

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
        color: patch.color ?? null,
        picture: patch.picture ?? null,
      }),
    ),
  readPictures: () => call(() => commands.gitProfilePictures()),
  retry: (id) => call(() => commands.gitProfileRetry(id)),
  removePlan: (id) => call(() => commands.gitProfileRemovePlan(id)),
  remove: (id, signOut) => call(() => commands.gitProfileRemove(id, signOut)),
  identity: (repoId) => call(() => commands.gitIdentity(repoId)),
  projectRepos: (projectId) => call(() => commands.gitProjectIdentities(projectId)),
  setIdentity: (repoId, choice) => call(() => commands.gitIdentitySet(repoId, choice)),
  cloneProfile: (projectId, url) => call(() => commands.gitCloneProfile(projectId, url)),
  listen: async (onchange) => {
    try {
      return await events.gitProfilesChanged.listen((event) => onchange(event.payload));
    } catch {
      // No core: nothing changes.
      return () => {};
    }
  },
  hosts: liveHosts,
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
