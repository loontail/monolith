// The interfaces the sessions UI is built against (docs/design/ui-sessions.md). The IPC of
// the session runtime (docs/design/session-runtime.md) implements them; until it lands the
// app uses `notConnected` (everything unavailable), and debug builds can swap in the dev
// mocks ($lib/dev). Components never call the core for these directly.
//
// Every method that writes to a PTY (TerminalSource.write, SessionPort.sendText, interrupt,
// stop, InteractionPort.answer) is called only from a user action in the window: a key in
// the focused terminal, Enter in the composer, a click (hard constraint 4).

import type {
  CliInfo,
  RuntimeStatus,
  DefaultLoginView,
  InteractionAnswer,
  InteractionRequest,
  ProfileId,
  ProfileView,
  ProjectId,
  RequestId,
  Result,
  SendResult,
  SessionEvent,
  SessionId,
  StopResult,
  TerminalEvent,
  TerminalInfo,
} from './types';

/** The user confirmed that a profile now signs in to another account than its pin. */
export interface IdentityConfirm {
  /** The `identityChanged` view the user saw (it carries what the runtime wants echoed). */
  view: ProfileView;
}

export interface TerminalSize {
  cols: number;
  rows: number;
}

/**
 * One terminal as a view sees it. Output that arrives before a view attaches (between
 * `session_start` and the chat view mounting, or a replayed scrollback) is kept and
 * delivered first, in order.
 */
export interface TerminalSource {
  /** The runtime's terminal id, once known. */
  readonly id: string | null;
  /** The user's typing (xterm.js onData, UTF-8 text) -> `terminal_write`. */
  write(data: string): void;
  /** The view's size -> `terminal_resize`. */
  resize(cols: number, rows: number): void;
  /**
   * Delivers output (raw bytes, `InvokeResponseBody::Raw` -> ArrayBuffer) and terminal
   * events to one view. `replay` marks scrollback replayed by `terminal_attach`: the view
   * must not send xterm.js's automatic answers to queries inside it. Returns the detach
   * function; detaching keeps the source running.
   */
  attach(
    onOutput: (chunk: ArrayBuffer, replay: boolean) => void,
    onEvent?: (event: TerminalEvent) => void,
  ): () => void;
  /** -> `terminal_close`: a login terminal's process ends; a session terminal detaches. */
  close(): void;
}

/** Session events arrive in batches (one channel per session). */
export type EventsHandler = (batch: SessionEvent[]) => void;

export interface StartedSession {
  sessionId: SessionId;
  terminal: TerminalSource;
}

export interface ProfilePort {
  /** -> `profiles_list` */
  list(): Promise<Result<ProfileView[]>>;
  /** -> `profile_create(label, color)`: state `needsSignIn`. */
  create(label: string, color: string): Promise<Result<ProfileView>>;
  /** -> `profile_login_start(profileId, cols, rows, onOutput, onEvents)` */
  loginStart(profileId: ProfileId, size: TerminalSize): Promise<Result<TerminalSource>>;
  /**
   * -> `terminal_attach(terminalId, ...)` for a login terminal that is still open (the UI
   * was reloaded while signing in): the same sign-in continues, nothing new starts.
   */
  loginAttach(terminalId: string): Promise<Result<TerminalSource>>;
  /**
   * -> `profile_check_sign_in`. `confirm` is the user's explicit "use the new account" on an
   * `identityChanged` view (null otherwise); the adapter turns it into what the command
   * takes (today a bool, later the view's fingerprint echoed back).
   */
  checkSignIn(profileId: ProfileId, confirm: IdentityConfirm | null): Promise<Result<ProfileView>>;
  /** -> `profile_adopt_default_detect()`: stores nothing. */
  adoptDefaultDetect(): Promise<Result<DefaultLoginView>>;
  /** -> `profile_adopt_default(label, color)`: only on the user's click. */
  adoptDefault(label: string, color: string): Promise<Result<ProfileView>>;
  /** -> `profile_update(profileId, label, color)` */
  update(profileId: ProfileId, label: string, color: string): Promise<Result<ProfileView>>;
  /** -> `profile_logout(profileId)` */
  logout(profileId: ProfileId): Promise<Result<ProfileView>>;
  /** -> `profile_remove(profileId)` */
  remove(profileId: ProfileId): Promise<Result<null>>;
}

export interface SessionPort {
  /** -> `session_start(projectId, profileId, cols, rows, onOutput, onEvents)` */
  start(
    projectId: ProjectId,
    profileId: ProfileId,
    size: TerminalSize,
    onEvents: EventsHandler,
  ): Promise<Result<StartedSession>>;
  /** -> `session_resume(sessionId, cols, rows, onOutput, onEvents)` */
  resume(sessionId: SessionId, size: TerminalSize, onEvents: EventsHandler): Promise<Result<StartedSession>>;
  /** -> `terminals_list()`: what to re-attach after a UI reload. */
  terminals(): Promise<Result<TerminalInfo[]>>;
  /** -> `terminal_attach(terminalId, onOutput, onEvents)`: replays the scrollback first. */
  attachTerminal(terminalId: string): Promise<Result<TerminalSource>>;
  /** -> `session_attach_events(sessionId, afterSeq, onEvents)`: true while running. */
  attachEvents(sessionId: SessionId, afterSeq: number, onEvents: EventsHandler): Promise<Result<boolean>>;
  /** -> `session_send_text(sessionId, text)`: through the input gate. */
  sendText(sessionId: SessionId, text: string): Promise<Result<SendResult>>;
  /** -> `session_interrupt(sessionId)`: one Esc, only while a turn runs. */
  interrupt(sessionId: SessionId): Promise<Result<null>>;
  /** -> `session_stop(sessionId, force)` */
  stop(sessionId: SessionId, force: boolean): Promise<Result<StopResult>>;
}

export interface InteractionPort {
  /** -> `interactions_open(sessionId | null)`: one session's cards, or all (the Inbox). */
  open(sessionId: SessionId | null): Promise<Result<InteractionRequest[]>>;
  /** -> `interaction_answer(requestId, answer)`; `optionId: null` = answer in terminal. */
  answer(requestId: RequestId, answer: InteractionAnswer): Promise<Result<null>>;
}

export interface CliPort {
  /** -> `cli_status()` */
  status(): Promise<Result<CliInfo>>;
  /** -> `runtime_status()`: bridge, native helpers, running sessions, warnings. */
  runtime(): Promise<Result<RuntimeStatus>>;
}

export interface Runtime {
  /** False while the build has no session runtime: the UI says so and offers nothing. */
  readonly available: boolean;
  readonly profiles: ProfilePort;
  readonly sessions: SessionPort;
  readonly interactions: InteractionPort;
  readonly cli: CliPort;
}
