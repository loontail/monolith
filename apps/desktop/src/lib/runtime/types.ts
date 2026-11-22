// Types of the session runtime's IPC surface, written by hand for Phase A of the sessions UI.
//
// They mirror crates/dardanus-core/src/interaction.rs and the commands described in
// docs/design/session-runtime.md (task/p2-runtime). REPLACE WITH THE GENERATED BINDINGS
// ($lib/ipc/bindings) when that branch lands: every name here matches the generated one, so
// the swap is an import change plus whatever the generator renamed.

import type { Profile, ProjectId, SessionStatus, Value } from '$lib/ipc/client';

export type SessionId = string;
export type ProfileId = string;
export type RequestId = string;
export type Timestamp = number;

// ---------------------------------------------------------------------------------------
// Errors

export type CommandErrorKind =
  | 'invalidValue'
  | 'notFound'
  /** Refused by a rule (identity check, version gate, locks, policy); `code` says which. */
  | 'refused'
  /** A needed part is not there (the bridge, the CLI, the database, the runtime itself). */
  | 'unavailable'
  | 'cli'
  | 'storage'
  | 'platform';

/** The error of every runtime command; `code` is stable, `message` is detail text. */
export interface CommandError {
  kind: CommandErrorKind;
  code: string | null;
  message: string;
}

export type Result<T> = { status: 'ok'; data: T } | { status: 'error'; error: CommandError };

// ---------------------------------------------------------------------------------------
// Interactions (crates/dardanus-core/src/interaction.rs)

export type InteractionKind =
  | { type: 'permission' }
  | { type: 'question' }
  | { type: 'planApproval' }
  | { type: 'elicitation' }
  | { type: 'auth' }
  | { type: 'other'; value: string };

export type OptionKind = 'allowOnce' | 'allowSession' | 'allowAlways' | 'deny' | 'cancel' | 'custom';

export interface InteractionOption {
  id: string;
  label: string;
  kind: OptionKind;
  /**
   * For "always" options: the exact scope the vendor offered (e.g. "session",
   * "localSettings", "projectSettings", "userSettings"); never widened (brief 8.4).
   */
  scope: string | null;
  detail: string | null;
}

export interface InteractionRequest {
  id: RequestId;
  sessionId: SessionId;
  itemId: string | null;
  kind: InteractionKind;
  title: string;
  /** Full tool input, plan text, questions, ... (shown in full before any decision). */
  payload: Value;
  /** Supplied by the adapter, from what the vendor offered. */
  options: InteractionOption[];
  /** JSON Schema for questions and elicitations. */
  form: Value | null;
  /** e.g. the hook timeout; after it the card turns read-only. */
  expiresAt: Timestamp | null;
}

export interface InteractionAnswer {
  /** `null` = hand back to the vendor's own UI (the terminal). */
  optionId: string | null;
  formValues: Value | null;
  message: string | null;
}

// ---------------------------------------------------------------------------------------
// Profiles and sign-in

export type SignInState =
  /** Created, never signed in. */
  | 'needsSignIn'
  | 'signedIn'
  /** The CLI reports no login (logged out, expired). */
  | 'signedOut'
  /** Signed in, but not usable: another method or folder (see `message`). */
  | 'mismatch'
  /** Signed in to another account or organization than the pin (see `message`). */
  | 'identityChanged';

/** One profile as the UI shows it. */
export interface ProfileView {
  profile: Profile;
  isDefault: boolean;
  signIn: SignInState;
  /** Why the sign-in is not usable, or what changed. */
  message: string | null;
  loginExpiresAt: Timestamp | null;
  checkedAt: Timestamp | null;
  /** Other profiles signed in to the same account (brief 5.3 warning). */
  sameAccountAs: ProfileId[];
  /** Removed: its history stays readable, it cannot start sessions. */
  removed: boolean;
  runningSessions: number;
  /** The open login terminal, if any. */
  loginTerminal: string | null;
}

/** The user's existing login as found by detection (nothing is stored). */
export interface DefaultLoginView {
  /** signedIn means it can be adopted. */
  signIn: SignInState;
  message: string | null;
  loginExpiresAt: Timestamp | null;
  configDirectory: string | null;
  alreadyAdopted: boolean;
}

// ---------------------------------------------------------------------------------------
// Terminals

/** Things a terminal reports besides its bytes. */
export type TerminalEvent =
  /** The program set the terminal title (OSC 0/2, parsed in Rust). */
  | { type: 'title'; title: string }
  | { type: 'bell' }
  /** The process ended (login terminals; sessions report through their timeline). */
  | { type: 'exited'; exitCode: number | null }
  /** The sign-in check that runs after a login terminal ends. */
  | { type: 'signIn'; profile: ProfileView };

export type TerminalKind =
  { type: 'session'; sessionId: SessionId } | { type: 'login'; profileId: ProfileId };

export interface TerminalInfo {
  terminalId: string;
  kind: TerminalKind;
  /** The process has ended; the terminal shows what it printed (sessions only). */
  ended: boolean;
}

// ---------------------------------------------------------------------------------------
// Sessions

export type EventKind =
  | { type: 'sessionCreated' }
  | { type: 'processStarted' }
  | { type: 'vendorSessionStarted' }
  | { type: 'vendorSessionEnded' }
  | { type: 'statusChanged' }
  | { type: 'userPrompt' }
  | { type: 'agentText' }
  | { type: 'toolCallStarted' }
  | { type: 'toolCallFinished' }
  | { type: 'toolCallFailed' }
  | { type: 'interactionOpened' }
  | { type: 'interactionAnswered' }
  | { type: 'interactionClosed' }
  | { type: 'subagentStarted' }
  | { type: 'subagentStopped' }
  | { type: 'taskListChanged' }
  | { type: 'backgroundTasksChanged' }
  | { type: 'compactionStarted' }
  | { type: 'compactionFinished' }
  | { type: 'usageUpdated' }
  | { type: 'rateLimitUpdated' }
  | { type: 'notification' }
  | { type: 'turnCompleted' }
  | { type: 'turnFailed' }
  | { type: 'processExited' }
  | { type: 'warning' }
  | { type: 'other'; value: string };

export type EventSource =
  'hook' | 'mod' | 'otel' | 'statusline' | 'osc' | 'stream' | 'transcript' | 'pty' | 'app';

/** A core event of one session (the timeline channel delivers them in batches). */
export interface SessionEvent {
  /** Per-session sequence number assigned by the store (0 until stored). */
  seq: number;
  ts: Timestamp;
  sessionId: SessionId;
  turnId: string | null;
  itemId: string | null;
  kind: EventKind;
  payload: Value;
  source: EventSource;
}

export type SendKind = 'sent' | 'queued' | 'held';

/** The result of sending input-box text through the input gate (brief 4.2). */
export interface SendResult {
  outcome: SendKind;
  /**
   * Whether any byte reached the terminal. `queued` + `false`: nothing was written and the
   * draft stays. `held` + `true`: the text sits in the terminal prompt without Enter.
   */
  written: boolean;
  /** Why it was held ("notStarted", "decisionOpen", "dialog", ...). */
  reason: string | null;
  /** Notes about the text that was sent (e.g. "shellMode", "trailingBackslash"); optional. */
  warnings?: string[];
}

export interface StopResult {
  /** `false` after a graceful stop: the CLI still runs; offer "End process" (force). */
  exited: boolean;
}

export type { ProjectId, SessionStatus };

// ---------------------------------------------------------------------------------------
// The installed CLI

export interface InstallCandidate {
  path: string;
  version: string | null;
  source: string;
  meetsGate: boolean;
}

export interface CliInfo {
  /** The executable sessions start (absolute), if one passes the gate. */
  selected: string | null;
  version: string | null;
  /** The minimum version Dardanus accepts. */
  gate: string;
  meetsGate: boolean;
  /** Why no install is usable. */
  problem: string | null;
  /** Every install found, in detection order. */
  candidates: InstallCandidate[];
  /** A debug-build executable override is active (fake-claude). */
  overrideActive: boolean;
}
