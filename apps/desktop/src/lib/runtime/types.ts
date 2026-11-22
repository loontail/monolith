// Types of the session runtime's IPC surface (docs/design/session-runtime.md), from the
// generated bindings. The UI uses the `_Serialize` shapes (what the core sends); the few
// local additions are marked and disappear when the generator emits them.

import type {
  CliInfo_Serialize,
  CommandError_Serialize,
  DefaultLoginView_Serialize,
  Event_Serialize,
  InstallCandidate_Serialize,
  InteractionAnswer_Serialize,
  InteractionOption_Serialize,
  InteractionRequest_Serialize,
  ProfileView_Serialize,
  RuntimeStatus_Serialize,
  RuntimeWarning_Serialize,
  SendResult_Serialize,
  TerminalEvent_Serialize,
} from '$lib/ipc/bindings';

export type {
  CommandErrorKind,
  EventKind,
  EventSource,
  InteractionKind,
  OptionKind,
  ProfileId,
  ProjectId,
  RequestId,
  SendKind,
  SessionId,
  SessionStatus,
  SignInState,
  StopResult,
  TerminalInfo,
  TerminalKind,
  Timestamp,
} from '$lib/ipc/bindings';

/** The error of every runtime command; `code` is stable, `message` is detail text. */
export type CommandError = CommandError_Serialize;

export type Result<T> = { status: 'ok'; data: T } | { status: 'error'; error: CommandError };

export type InteractionOption = InteractionOption_Serialize;
export type InteractionRequest = InteractionRequest_Serialize;
export type InteractionAnswer = InteractionAnswer_Serialize;
export type ProfileView = ProfileView_Serialize;
export type DefaultLoginView = DefaultLoginView_Serialize;
export type TerminalEvent = TerminalEvent_Serialize;
/** A core event of one session (the timeline channel delivers them in batches). */
export type SessionEvent = Event_Serialize;
export type CliInfo = CliInfo_Serialize;
export type InstallCandidate = InstallCandidate_Serialize;
export type RuntimeStatus = RuntimeStatus_Serialize;
export type RuntimeWarning = RuntimeWarning_Serialize;

/**
 * The result of sending input-box text through the input gate (brief 4.2).
 * LOCAL ADDITION: `warnings` (e.g. "shellMode", "trailingBackslash") arrives with
 * task/p2-runtime-fixes; until then it is absent.
 */
export type SendResult = SendResult_Serialize & { warnings?: string[] };
