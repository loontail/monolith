// What the UI knows of Git profiles (docs/design/redesign/git-profiles.md 6.2, 6.17). Profiles,
// their repositories and what is pending are the core's (GP-1) and come from the generated
// bindings. Hosts, sign-ins and keys are GP-2's: their commands are not in the bindings yet, so
// their shapes are written here as 6.17 gives them, and the live port has none (`hosts: null`).

import type {
  CommandError_Serialize,
  GitHostView_Serialize,
  GitProfileView_Serialize,
  GitProfilesView_Serialize,
  GitToolsView_Serialize,
  HostKind,
  IdentityChanged_Serialize,
  ProfileSaved_Serialize,
  ProjectRepo_Serialize,
  RemoveDone_Serialize,
  RepoIdentity_Serialize,
  SignInMethod,
  SigningFormat,
} from '$lib/ipc/bindings';

export type {
  GitHostId,
  GitProfileId,
  GitProfilesChanged,
  HostKind,
  HostState,
  IdentityChoice,
  IdentityDrift,
  IdentitySource,
  PendingRepo,
  RemovePlan,
  SignInMethod,
  SigningFormat,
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

/** A command's answer. */
export type Result<T> = { status: 'ok'; data: T } | { status: 'error'; error: CommandError };

/** What a profile's fields are changed to (`git_profile_update`). */
export interface ProfilePatch {
  label?: string;
  authorName?: string;
  authorEmail?: string;
}

// ---- Hosts, sign-ins and keys (GP-2) ----

/** How a host can be signed in to on this computer (`git_host_options`). */
export interface HostOptions {
  /** The methods that exist here, the default first. */
  readonly methods: readonly SignInMethod[];
  /** Accounts of this host already signed in on this computer (GitHub with Credential Manager). */
  readonly accounts: readonly string[];
  /** The page where a token is made. */
  readonly tokenUrl: string | null;
}

/** What "Sign in" or "Connect" in the Connect dialog asks for (`git_host_connect`). */
export interface ConnectRequest {
  readonly kind: HostKind;
  readonly address: string;
  readonly method: SignInMethod;
  /** One of `HostOptions.accounts`. */
  readonly account: string | null;
  /** Typed in the dialog; it crosses once and is never kept by the UI. */
  readonly token: string | null;
  /** The user name of a token on an unknown https server, the e-mail of a Bitbucket token. */
  readonly user: string | null;
  readonly sshKeyId: string | null;
  /** A code to type on the host's page instead of a browser that opens by itself. */
  readonly device: boolean;
}

/** What a running sign-in says (6.17). */
export type SignInEvent =
  | { readonly kind: 'browser' }
  | { readonly kind: 'window' }
  | { readonly kind: 'code'; readonly code: string; readonly url: string }
  | { readonly kind: 'chooseAccount'; readonly accounts: readonly string[] }
  | {
      readonly kind: 'hostKey';
      readonly algorithm: string;
      readonly fingerprint: string;
      /** It is the one the host publishes, pinned in the app. */
      readonly published: boolean;
    }
  | { readonly kind: 'checking' }
  | { readonly kind: 'otherAccount'; readonly expected: string; readonly actual: string }
  | { readonly kind: 'done'; readonly host: GitHostView }
  | { readonly kind: 'failed'; readonly code: string; readonly message: string };

/** The user's answer to a question of a running sign-in. */
export type FlowAnswer =
  | { readonly kind: 'account'; readonly account: string }
  | { readonly kind: 'trustHostKey' }
  | { readonly kind: 'useActual' };

/** What of a host the open row changes (`git_host_update`). */
export interface HostPatch {
  readonly method?: SignInMethod;
  /** The account of the machine's sign-in (GitHub with several). */
  readonly account?: string;
  /** Null: the profile's own e-mail. */
  readonly commitEmail?: string | null;
  readonly keyId?: string | null;
}

/** A key a profile can sign with (`git_signing_keys`). */
export interface SigningKeyView {
  readonly id: string;
  readonly format: SigningFormat;
  readonly name: string;
  /** "Ed25519, SHA256:abc…", "sam@home.example, expires 2027-03-01". */
  readonly detail: string;
}

/** An SSH key of this computer (`git_ssh_keys`): its public half only. */
export interface SshKeyView {
  readonly id: string;
  readonly name: string;
  /** "Ed25519, SHA256:abc…". */
  readonly detail: string;
}

/** The host and key commands of GP-2. */
export interface HostsPort {
  options(profileId: string, kind: ConnectRequest['kind'], address: string): Promise<Result<HostOptions>>;
  /** Starts a sign-in; its events come to `onEvent`. The answer is the flow's id. */
  connect(
    profileId: string,
    request: ConnectRequest,
    onEvent: (event: SignInEvent) => void,
  ): Promise<Result<string>>;
  /** "Sign in again", "Check", "Replace token". */
  again(hostId: string, onEvent: (event: SignInEvent) => void): Promise<Result<string>>;
  answer(flowId: string, answer: FlowAnswer): Promise<Result<null>>;
  cancel(flowId: string): Promise<Result<null>>;
  update(hostId: string, patch: HostPatch): Promise<Result<ProfileSaved>>;
  /** Is the sign-in still good: when a row opens, at most every 5 minutes. */
  check(hostId: string): Promise<Result<GitHostView>>;
  disconnect(hostId: string): Promise<Result<ProfileSaved>>;
  signingKeys(profileId: string): Promise<Result<SigningKeyView[]>>;
  setSigning(profileId: string, on: boolean, keyId: string | null): Promise<Result<ProfileSaved>>;
  sshKeys(): Promise<Result<SshKeyView[]>>;
  createSshKey(name: string): Promise<Result<SshKeyView>>;
  publicKey(keyId: string): Promise<Result<string>>;
}
