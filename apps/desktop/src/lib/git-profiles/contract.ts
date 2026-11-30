// What the UI knows of Git profiles: profiles,
// their repositories and what is pending, and hosts, sign-ins and keys, all as the
// generated bindings give them.

import type {
  AgainRequest_Deserialize,
  CommandError_Serialize,
  ConnectRequest_Deserialize,
  GitHostPatch_Deserialize,
  GitHostView_Serialize,
  GitProfileView_Serialize,
  GitProfilesView_Serialize,
  GitToolsView_Serialize,
  HostKind,
  HostOptions_Serialize,
  HostSignOut,
  IdentityChanged_Serialize,
  ProfilePicture,
  ProfileSaved_Serialize,
  ProjectRepo_Serialize,
  RemoveDone_Serialize,
  RepoIdentity_Serialize,
  SignInAnswer,
  SignInEvent_Deserialize,
  SigningKeyView,
  SshKeyView_Serialize,
} from '$lib/ipc/bindings';

export type {
  GitHostId,
  GitProfileId,
  GitProfilesChanged,
  HostKind,
  HostSignOut,
  HostState,
  IdentityChoice,
  IdentityDrift,
  IdentitySource,
  PendingRepo,
  ProfilePicture,
  RemovePlan,
  SignInMethod,
  SigningFormat,
  SigningKeyView,
} from '$lib/ipc/bindings';

export type CommandError = CommandError_Serialize;
export type GitHostView = GitHostView_Serialize;
export type GitProfileView = GitProfileView_Serialize;
export type GitProfilesView = GitProfilesView_Serialize;
export type GitToolsView = GitToolsView_Serialize;
export type IdentityChanged = IdentityChanged_Serialize;
export type ProfileSaved = ProfileSaved_Serialize;
/** A repository of a project with who commits in it (Settings › Projects). */
export type ProjectRepo = ProjectRepo_Serialize;
export type RemoveDone = RemoveDone_Serialize;
export type RepoIdentity = RepoIdentity_Serialize;

/** How a host can be signed in to on this computer (`git_host_options`). */
export type HostOptions = HostOptions_Serialize;
/** What "Sign in" or "Connect" asks for (`git_host_connect`); its token crosses once. */
export type ConnectRequest = ConnectRequest_Deserialize;
/** "Sign in again", "Check", "Replace token", or another way to sign in (`git_host_again`). */
export type AgainRequest = AgainRequest_Deserialize;
/** What of a host the open row changes (`git_host_update`). */
export type HostPatch = GitHostPatch_Deserialize;
/** The user's answer to a question of a running sign-in. */
export type FlowAnswer = SignInAnswer;
/** An SSH key of this computer (`git_ssh_keys`): its public half only. */
export type SshKeyView = SshKeyView_Serialize;

/**
 * What a running sign-in says (6.17). The core sends every field of the host it connected, so a
 * done sign-in carries the host as the page lists it.
 */
export type SignInEvent =
  Exclude<SignInEvent_Deserialize, { kind: 'done' }> | { readonly kind: 'done'; readonly host: GitHostView };

/** A command's answer. */
export type Result<T> = { status: 'ok'; data: T } | { status: 'error'; error: CommandError };

/** What a profile's fields are changed to (`git_profile_update`). */
export interface ProfilePatch {
  label?: string;
  authorName?: string;
  authorEmail?: string;
  /** One of the rings' colours. */
  color?: string;
  picture?: ProfilePicture;
}

/** The host and key commands. A sign-in's id is a number of this run. */
export interface HostsPort {
  options(profileId: string, kind: HostKind, address: string): Promise<Result<HostOptions>>;
  /** Starts a sign-in; its events come to `onEvent`. The answer is the sign-in's id. */
  connect(
    profileId: string,
    request: ConnectRequest,
    onEvent: (event: SignInEvent) => void,
  ): Promise<Result<number>>;
  /** "Sign in again", "Check", "Replace token". */
  again(
    hostId: string,
    request: AgainRequest,
    onEvent: (event: SignInEvent) => void,
  ): Promise<Result<number>>;
  answer(flowId: number, answer: FlowAnswer): Promise<Result<null>>;
  cancel(flowId: number): Promise<Result<null>>;
  update(hostId: string, patch: HostPatch): Promise<Result<ProfileSaved>>;
  /** Is the sign-in still good: when a row opens, at most every 5 minutes. */
  check(hostId: string): Promise<Result<GitHostView>>;
  /** What Disconnect would do to the sign-in: the words of its question. */
  disconnectPlan(hostId: string): Promise<Result<HostSignOut>>;
  disconnect(hostId: string): Promise<Result<ProfileSaved>>;
  signingKeys(profileId: string): Promise<Result<SigningKeyView[]>>;
  setSigning(profileId: string, on: boolean, keyId: string | null): Promise<Result<ProfileSaved>>;
  sshKeys(): Promise<Result<SshKeyView[]>>;
  /** A new key in the user's `.ssh`; its comment is the profile's e-mail when one is given. */
  createSshKey(name: string, profileId: string | null): Promise<Result<SshKeyView>>;
  publicKey(keyId: string): Promise<Result<string>>;
}
