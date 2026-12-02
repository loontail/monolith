// The interfaces the UI is built against. Chats run on the structured transport; the desktop
// IPC ($lib/runtime/ipc) implements them; `notConnected` answers everything with `unavailable`;
// debug builds can swap in the dev mocks ($lib/dev). Components never call the core for these directly.
//
// Every method that reaches a CLI process (SessionPort.send, interrupt, stop, setModel,
// setPermissionMode, setBypassOptIn, applySettings, InteractionPort.answer,
// TrustPort.accept, the sign-in starts, TerminalSource.write) is called only from a user
// action in the window: a key in the composer or the focused login console, a click (hard
// constraint 4).

import type { ContextFile, ContextFiles, InputCause } from '$lib/ipc/bindings';
import type { ExtensionChoices } from '$lib/chat/events/extensions';
import type {
  AccountLimits,
  AccountLook,
  ApplyOutcome,
  AutostartView,
  BackgroundResult,
  ChatOptions,
  ChatSendResult,
  CommandError,
  CliInfo,
  ContinuePreview,
  ContinueResult,
  EffortSettings,
  HandOffDraft,
  IdleChat,
  InteractionAnswer,
  InteractionRequest,
  LimitReset,
  LineageLink,
  LineagePage,
  BypassResult,
  ChatMode,
  ModelInfo,
  NotificationsState,
  NotifyKind,
  NotifyOutcome,
  OutgoingMessage,
  PendingLinkView,
  PolicyView,
  ProfileId,
  ProfileView,
  RuleRef,
  RuleRemoved,
  RuleRestored,
  RulesView,
  SettingsPlace,
  ShownFile,
  ProjectId,
  QuitAnswer,
  QuitOutcome,
  QuitRequested,
  RequestId,
  Result,
  RuntimeStatus,
  SessionEvent,
  SessionId,
  SettingsApplied,
  SettingsPage,
  SignInEvent,
  StopIdleResult,
  TaskOutputView,
  TerminalEvent,
  TrustStatus,
  RemovalCheck,
  RemovalDone,
  Worktree,
  WorktreeCreated,
  WorktreeId,
  WorktreeBranch,
  WorktreePlan,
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
 * One terminal as a view sees it (only the sign-in console has one now). Output that
 * arrives before the view attaches is kept and delivered first, in order.
 */
export interface TerminalSource {
  /** The runtime's terminal id, once known. */
  readonly id: string | null;
  /**
   * The user's typing (xterm.js onData, UTF-8 text) -> `terminal_write`. A shell terminal
   * passes the user event behind it (lib/terminal/input.ts) -> `shell_write`.
   */
  write(data: string, cause?: InputCause): void;
  /** The view's size -> `terminal_resize`. */
  resize(cols: number, rows: number): void;
  /** The view has taken in this much output: more may come (a shell -> `shell_ack`). */
  ack?(bytes: number): void;
  /**
   * Delivers output (raw bytes) and terminal events to one view. `replay` marks scrollback
   * replayed by `terminal_attach`: the view must not answer queries inside it. Returns the
   * detach function; detaching keeps the source running.
   */
  attach(
    onOutput: (chunk: ArrayBuffer, replay: boolean) => void,
    onEvent?: (event: TerminalEvent) => void,
  ): () => void;
  /** -> `terminal_close`: the login process ends. */
  close(): void;
}

/** A running sign-in without a console (an MCP server's). */
export interface SignInHandle {
  /** Ends the login process. */
  cancel(): void;
}

/** How the CLI's sign-in runs: in the browser, or in a console of this size. */
export type SignInMode = { mode: 'browser' } | ({ mode: 'console' } & TerminalSize);

/** A sign-in of the CLI that runs. */
export interface SignInRun {
  /** Its console, where it has one. */
  readonly terminal: TerminalSource | null;
  /** Ends the login process. */
  cancel(): void;
}

/** The sign-in of a link that runs. */
export interface LinkRun extends SignInRun {
  readonly linkId: string;
}

export type SignInHandler = (event: SignInEvent) => void;

/** Session events arrive in batches (one channel per session). */
export type EventsHandler = (batch: SessionEvent[]) => void;

export interface ProfilePort {
  /** -> `profiles_list` */
  list(): Promise<Result<ProfileView[]>>;
  /**
   * Links an account (`profile_link_start`): the CLI's own sign-in for a new folder; the account
   * exists once it worked, in `look`. `exited`, then `linked` or `linkEnded`. Nothing reads or
   * relays codes or tokens.
   */
  linkStart(
    label: string,
    look: AccountLook,
    mode: SignInMode,
    onEvent: SignInHandler,
  ): Promise<Result<LinkRun>>;
  /** -> `profile_link_retry`: its sign-in again; one that still runs ends first. */
  linkRetry(linkId: string, mode: SignInMode, onEvent: SignInHandler): Promise<Result<LinkRun>>;
  /** -> `profile_link_cancel`: no account, no signed-in folder. */
  linkCancel(linkId: string): Promise<Result<null>>;
  /** -> `profile_link_status`: the link in progress (after a UI reload). */
  linkStatus(): Promise<Result<PendingLinkView | null>>;
  /**
   * An account's sign-in again (`profile_login_start`): `exited`, then `signIn`, or `linkEnded` when
   * its check could not run. `stopChats`: the account's running chats end first.
   */
  signIn(
    profileId: ProfileId,
    mode: SignInMode,
    stopChats: boolean,
    onEvent: SignInHandler,
  ): Promise<Result<SignInRun>>;
  /** Joins a sign-in that still runs after a UI reload (`terminal_attach`). */
  signInAttach(terminalId: string, onEvent: SignInHandler): Promise<Result<SignInRun>>;
  /**
   * -> `profile_check_sign_in`. `confirm` is the user's explicit "Use it" on an
   * `identityChanged` view (null otherwise).
   */
  checkSignIn(profileId: ProfileId, confirm: IdentityConfirm | null): Promise<Result<ProfileView>>;
  /** -> `profile_rename(profileId, label)`: `labelInvalid`, `labelTaken`. */
  rename(profileId: ProfileId, label: string): Promise<Result<ProfileView>>;
  /** -> `profile_set_look(profileId, look)`: its colour and its sign; `lookInvalid`. */
  setLook(profileId: ProfileId, look: AccountLook): Promise<Result<ProfileView>>;
  /** -> `profile_logout(profileId, stopChats)` */
  logout(profileId: ProfileId, stopChats: boolean): Promise<Result<ProfileView>>;
  /** -> `profile_remove(profileId, stopChats)` */
  remove(profileId: ProfileId, stopChats: boolean): Promise<Result<null>>;
  /**
   * -> `profile_models(profileId)`: the model catalog the profile's CLI last reported (a
   * read; empty before any chat of the profile ran).
   */
  models(profileId: ProfileId): Promise<Result<ModelInfo[]>>;
  /**
   * -> `profile_models_check(profileId)`: the user opened the model menu of an account whose
   * catalog is not kept yet: a process of the account's own answers `initialize` with it and ends.
   * A kept catalog comes as it is.
   */
  checkModels(profileId: ProfileId): Promise<Result<ModelInfo[]>>;
  /** -> `project_accounts()`: the account the last chat of each project started under. A read. */
  projectAccounts(): Promise<Result<Partial<Record<ProjectId, ProfileId>>>>;
  /**
   * -> `account_continue_set(profileId, targetId, on)`: the user's switch "Chats may continue in"
   * of an organization's account (`notOrganization` for any other). The targets on now.
   */
  continueSet(profileId: ProfileId, targetId: ProfileId, on: boolean): Promise<Result<ProfileId[]>>;
  /** Follows `account-changed` until the returned function is called. */
  onChanged(handler: (profileId: ProfileId) => void): () => void;
}

export interface SessionPort {
  /**
   * -> `session_start(projectId, profileId, options, worktreeId, handoffFrom, bypass, onEvents)`.
   * Refused with code `trustRequired` while the folder is not trusted (TrustPort); with
   * `worktreeId` the chat runs in that Monolith worktree, whose folder asks for its own trust.
   * `handoffFrom`: the chat whose summary this one starts with (the hand-off dialog only; its
   * own project and worktree, `continueNotAllowed` under the organization gate). `bypass`: the
   * user turned Bypass on for this new chat in its question: it starts with the opt-in
   * (`bypassUnavailable` where policy turns it off). `setup`: it is the worktree's first chat and
   * its project's command for new worktrees is due there.
   */
  start(
    projectId: ProjectId,
    profileId: ProfileId,
    options: ChatOptions,
    onEvents: EventsHandler,
    worktreeId?: WorktreeId | null,
    handoffFrom?: SessionId | null,
    bypass?: boolean,
  ): Promise<Result<{ sessionId: SessionId; setup: WorktreeId | null }>>;
  /**
   * -> `session_send(sessionId, message)`: the user's message. Sent while a turn runs, the
   * CLI queues it; sent to a chat whose process ended, the runtime starts it again with
   * `--resume` first (there is no separate resume command).
   */
  send(sessionId: SessionId, message: OutgoingMessage): Promise<Result<ChatSendResult>>;
  /** -> `session_interrupt(sessionId)`: only while a turn runs. */
  interrupt(sessionId: SessionId): Promise<Result<null>>;
  /**
   * -> `session_stop(sessionId, force)`: the process ends; the next message resumes the
   * chat. `force` (the `backgroundWork` refusal's Stop, whose input is closed already) ends
   * it through the job at once.
   */
  stop(sessionId: SessionId, force?: boolean): Promise<Result<{ exited: boolean }>>;
  /**
   * -> `session_set_model`: now while the process runs, otherwise at the next start; with the
   * chat's stored options after it.
   */
  setModel(sessionId: SessionId, model: string | null): Promise<Result<ApplyOutcome>>;
  /**
   * -> `session_set_permission_mode`: as `setModel`. Bypass only after the chat's opt-in
   * (`bypassNotOptedIn`), where the runtime allows it (`bypassUnavailable`); a process
   * started before the opt-in takes it at its restart.
   */
  setPermissionMode(sessionId: SessionId, mode: ChatMode): Promise<Result<ApplyOutcome>>;
  /**
   * -> `session_options(sessionId)`: the chat's stored options, what its next start or resume
   * uses. A read; nothing reaches a CLI.
   */
  options(sessionId: SessionId): Promise<Result<ChatOptions>>;
  /**
   * -> `session_set_bypass_opt_in(sessionId, on)`: only from "Turn on" in the bypass question,
   * which shows each time, or "Turn off". Refused with `bypassUnavailable` for a removed
   * worktree's chat or under policy. A running process launched with the other setting restarts:
   * turned on, on the click while it is quiet, else once its work is done; turned off, at the next
   * message.
   */
  setBypassOptIn(sessionId: SessionId, on: boolean): Promise<Result<BypassResult>>;
  /**
   * -> `session_apply_settings(sessionId, {effort, ultracode})`: always both. Now while the
   * process runs (then what the CLI applies), otherwise at the next start.
   */
  applySettings(sessionId: SessionId, settings: EffortSettings): Promise<Result<SettingsApplied>>;
  /**
   * -> `session_attach_events(sessionId, afterSeq, onEvents)`: stored events after
   * `afterSeq` first, then live ones (transient deltas live only). True while running.
   */
  attachEvents(sessionId: SessionId, afterSeq: number, onEvents: EventsHandler): Promise<Result<boolean>>;
  /** -> `chat_rename(sessionId, title)` */
  rename(sessionId: SessionId, title: string): Promise<Result<null>>;
  /**
   * -> `session_remove_folder(sessionId, folder)`: the user removes one of the chat's Folders;
   * the next start no longer passes it. Returns the folders left.
   */
  removeFolder(sessionId: SessionId, folder: string): Promise<Result<string[]>>;
  /**
   * -> `profile_idle_chats(profileId)`: the account's running chats that may be closed now
   * (no turn, card, pending request or background work); the cap refusal lists them. A read.
   */
  idleChats(profileId: ProfileId): Promise<Result<IdleChat[]>>;
  /**
   * -> `profile_stop_idle_chats(profileId, sessionIds)`: only from "Stop idle chats of
   * <account>" on the cap refusal. Their input closes (nothing is written to a CLI) and the
   * call waits for them to end; the caller then retries its launch once, on the same click.
   */
  stopIdle(profileId: ProfileId, sessionIds: SessionId[]): Promise<Result<StopIdleResult>>;
  /**
   * -> `session_stop_task(sessionId, taskId)`: the user's Stop on one background task (a
   * background agent's block, "Stop all"). Refused with `unknownTask` (it does not run),
   * `notAvailable` (the CLI does not take it); nothing is written then.
   */
  stopTask(sessionId: SessionId, taskId: string): Promise<Result<null>>;
  /**
   * -> `session_background(sessionId, toolUseId)`: Run in background (Ctrl+B) on the click;
   * `noTurnRunning`, `unknownTask`, `notAvailable`.
   */
  background(sessionId: SessionId, toolUseId: string | null): Promise<Result<BackgroundResult>>;
  /**
   * -> `session_task_output(sessionId, taskId, visible)`: a shell's or monitor's output, on
   * the click (`visible` false) or as the refresh of the output expander the user opened
   * while it shows (at most every 2 s; sooner, the last read comes back `cached`).
   * Never from a chip, a hidden chat or a timer of its own.
   */
  taskOutput(sessionId: SessionId, taskId: string, visible: boolean): Promise<Result<TaskOutputView>>;
  /**
   * -> `session_cancel_queued(sessionId, itemId)`: take back a queued message on the click
   * (`cancel_async_message`); after the CLI's receipt `messagesCancelled` with `reason:
   * "takenBack"` removes the bubble. `notQueued` when it no longer waits.
   */
  cancelQueued(sessionId: SessionId, itemId: string): Promise<Result<null>>;
  /**
   * -> `session_send_now(sessionId, itemId)`: Send now on a queued message (one
   * click): taken back as above, then the same message with `priority: "now"`; the result
   * names the new message. `notQueued` when it no longer waits (nothing is sent again).
   */
  sendNow(sessionId: SessionId, itemId: string): Promise<Result<ChatSendResult>>;
  /**
   * -> `session_archive(sessionId, archived, stop)`: the chat leaves the side bar and the strip,
   * or comes back (only the user archives a chat). An idle process ends quietly; work
   * that runs (a turn, an open card, background tasks, a schedule) is refused with `chatWorking`
   * unless `stop`, the answer of "Stop and archive?".
   */
  archive(sessionId: SessionId, archived: boolean, stop: boolean): Promise<Result<null>>;
  /**
   * -> `session_delete(sessionId)`: Delete… after the user confirmed it: a running
   * process is stopped first; the chat, its history and attachments leave Monolith. The
   * CLI's own transcript follows its retention.
   */
  remove(sessionId: SessionId): Promise<Result<null>>;
  /**
   * -> `session_export_markdown(sessionId)`: the system save dialog picks the file; the
   * path written, or null when the user cancelled. Nothing reaches a CLI.
   */
  exportMarkdown(sessionId: SessionId): Promise<Result<string | null>>;
  /**
   * -> `session_export_show(path)`: "Show in Explorer" on the notice of an export or a Save as;
   * only a file one of them wrote in this run (`notExported`).
   */
  exportShow(path: string): Promise<Result<null>>;
  /**
   * -> `attachment_thumbnail(sessionId, hash)`: the thumbnail of an image the chat stored
   * (a sent image, a tool-result screenshot), as raw bytes. A read only.
   */
  thumbnail(sessionId: SessionId, hash: string): Promise<Result<ArrayBuffer>>;
  /**
   * -> `attachment_save_as(sessionId, hash, name)`: Save as for an image the chat stored, on the
   * user's click: the system save dialog suggests `name` with the image's own extension, then the
   * kept original is written there. The path written, or null when the user cancelled;
   * `notFound` when only its thumbnail is kept.
   */
  saveImage(sessionId: SessionId, hash: string, name: string): Promise<Result<string | null>>;
  /**
   * -> `session_branch(sessionId, fromItem, onEvents)`: Branch chat, or Branch from here on
   * the latest user message (`fromItem`, its item id), on the user's click. A new chat
   * of the same account continues this one's conversation; the original stays as it is. It
   * launches on the same click (only the handshake reaches the CLI); the caller sends the
   * first message only when the user typed one. Refused with `sourceBusy`, `noTranscript`,
   * `chatIdentityChanged`, `branchPointUnavailable`, `trustRequired`, or a launch refusal;
   * none leaves a chat behind.
   */
  branch(
    sessionId: SessionId,
    fromItem: string | null,
    onEvents: EventsHandler,
  ): Promise<Result<{ sessionId: SessionId }>>;
  /**
   * -> `session_continue_preview(sessionId, target)`: whether the chat may go on in `target` and
   * what the dialog says, with the token of what it saw. A read: nothing is copied or launched.
   */
  continuePreview(sessionId: SessionId, target: ProfileId): Promise<Result<ContinuePreview>>;
  /**
   * -> `session_continue(sessionId, target, token)`: only from the Continue dialog. The chat goes
   * on in `target` in place; nothing is launched and nothing reaches a CLI until the user's next
   * message. Refused with the dialog's codes (`continueStale` when the token
   * is old).
   */
  continueIn(sessionId: SessionId, target: ProfileId, token: string): Promise<Result<ContinueResult>>;
  /** -> `session_continue_undo(sessionId)`: Undo on the move's divider; `cannotUndo` after a message. */
  continueUndo(sessionId: SessionId): Promise<Result<number>>;
  /**
   * -> `session_handoff_draft(sessionId, target)`: the summary a hand-off starts with, built from
   * the chat's stored events (no model call). A read.
   */
  handOffDraft(sessionId: SessionId, target: ProfileId): Promise<Result<HandOffDraft>>;
  /** -> `session_lineage(sessionId)`: the parents a branch continues, oldest first. A read. */
  lineage(sessionId: SessionId): Promise<Result<LineageLink[]>>;
  /**
   * -> `session_lineage_events(sessionId, parentId, afterSeq)`: one page of a parent's stored
   * events up to its fork point (by reference: the parent's retention applies). A read.
   */
  lineageEvents(sessionId: SessionId, parentId: SessionId, afterSeq: number): Promise<Result<LineagePage>>;
}

export interface TrustPort {
  /**
   * -> `project_trust_status(projectId, sessionId, worktreeId)`: what the folder will run,
   * and its fingerprint; with a chat, also the mods its resume loads from its own mods
   * folder. A worktree chat (the chat's own, or `worktreeId` for a new one) looks at the
   * worktree's folder, which has its own trust.
   */
  status(
    projectId: ProjectId,
    sessionId?: SessionId | null,
    worktreeId?: WorktreeId | null,
  ): Promise<Result<TrustStatus>>;
  /**
   * -> `project_trust_accept(projectId, fingerprint, sessionId, worktreeId)`: only on "Trust
   * this folder"; refused with `trustChanged` when the folder changed since it was shown.
   */
  accept(
    projectId: ProjectId,
    fingerprint: string,
    sessionId?: SessionId | null,
    worktreeId?: WorktreeId | null,
  ): Promise<Result<TrustStatus>>;
  /** -> `project_trust_revoke(projectId)`: only on "Stop trusting". */
  revoke(projectId: ProjectId): Promise<Result<null>>;
}

/**
 * Monolith worktrees. `plan`, `list` and `removalCheck` read; `create` and `remove` run only on
 * the user's click (hard constraint 4). Monolith never fetches, commits or pushes here.
 */
export interface WorktreePort {
  /** -> `worktree_plan(projectId, repo)`: the branch, folder, hooks and copies a create would
   * make, in a listed repository (null: the one the project folder is in). */
  plan(projectId: ProjectId, repo: string | null): Promise<Result<WorktreePlan>>;
  /**
   * -> `worktree_create(projectId, repo, branch, base, hooks)`, `hooks` the `sha` of each hook the
   * plan showed: refused with `trustRequired` until the project folder is trusted (git runs the
   * repository's hooks), `hooksChanged` when a hook is new or another one since the plan,
   * `worktreeExists` when a new branch is there already, `branchInUse` when an existing one is
   * checked out somewhere.
   */
  create(
    projectId: ProjectId,
    repo: string | null,
    branch: WorktreeBranch,
    base: string,
    hooks: string[],
  ): Promise<Result<WorktreeCreated>>;
  /** -> `worktree_list(projectId | null)`: removed ones included. */
  list(projectId: ProjectId | null): Promise<Result<Worktree[]>>;
  /** -> `worktree_removal_check(worktreeId)`: the checks before a removal. */
  removalCheck(worktreeId: WorktreeId): Promise<Result<RemovalCheck>>;
  /**
   * -> `worktree_remove(worktreeId, confirmed)`: the checks run again; refused with
   * `worktreeNotClean` or `confirmationNeeded`. The branch stays.
   */
  remove(worktreeId: WorktreeId, confirmed: string[]): Promise<Result<RemovalDone>>;
}

export interface InteractionPort {
  /** -> `interactions_open(sessionId | null)`: one session's cards, or all (the Inbox). */
  open(sessionId: SessionId | null): Promise<Result<InteractionRequest[]>>;
  /** -> `interaction_answer(requestId, answer)`; `optionId: null` = Deny with the message. */
  answer(requestId: RequestId, answer: InteractionAnswer): Promise<Result<null>>;
}

export interface CliPort {
  /** -> `cli_status()` */
  status(): Promise<Result<CliInfo>>;
  /** -> `runtime_status()`: bridge, pseudo console, running sessions, warnings. */
  runtime(): Promise<Result<RuntimeStatus>>;
}

/**
 * The managed policy: read-only. Nothing here writes a setting or offers another account
 * (hard constraints 5 and 8).
 */
export interface PolicyPort {
  /**
   * -> `policy_view(profileId, projectId)`: the keys that turn features off for the profile
   * (and the project folder when given), each with its source. The view is watched from
   * then on.
   */
  view(profileId: ProfileId, projectId: ProjectId | null): Promise<Result<PolicyView>>;
  /** `policy-changed`: a watched view changed. Returns the unsubscribe function. */
  onChanged(handler: (view: PolicyView) => void): () => void;
}

/** What a Usage view's reads did. */
export interface UsageViewRead {
  /** The kinds asked now (`get_context_usage`, `get_settings`). */
  asked: string[];
  /** The kinds Claude Code did not answer (refused, timed out, not offered), and why. */
  failed: { subtype: string; error: CommandError }[];
}

/**
 * Context usage of a chat and the plan limits of accounts. `view` is the
 * call of a Usage view the user opened and that is on screen (the Context panel's Usage and Loaded
 * tabs, and their Try again): when it opens and at most once after each finished turn while it
 * stays open; never from an always-visible chip, a hidden chat or a timer. The runtime bounds it
 * anyway. Limits only inform (hard constraint 5).
 */
export interface UsagePort {
  /**
   * -> `session_usage_view(sessionId, again)`: the CLI's context breakdown and applied effort;
   * the answers arrive as `contextUsageReported` and `settingsReported`. `again`: the user's Try
   * again, which may read a kind that was not answered once more this turn.
   */
  view(sessionId: SessionId, again: boolean): Promise<Result<UsageViewRead>>;
  /** -> `profiles_limits()`: what is kept of every account's plan windows. A read. */
  limits(): Promise<Result<Partial<Record<ProfileId, AccountLimits>>>>;
  /**
   * -> `profiles_limits_refresh(profileIds)`: the account menu or the accounts' page the user opened.
   * A chat of the account that runs is asked, at most once a minute; nothing is started. What it
   * answers arrives through `onChanged`.
   */
  refresh(profileIds: readonly ProfileId[]): Promise<Result<null>>;
  /** -> `profile_limits_check(profileId)`: only from the user's "Check". */
  check(profileId: ProfileId): Promise<Result<AccountLimits>>;
  /** Follows `limits-changed` until the returned function is called. */
  onChanged(handler: (profileId: ProfileId) => void): () => void;
}

/** A Context panel's read, or an MCP click's answer. */
export interface McpRead {
  /** `mcp_status` was written now. */
  asked: boolean;
  /** When the open view may ask again (a server is pending), in ms; null: not again. */
  nextInMs: number | null;
}

/** "Turn off here" and "Turn on here": one change of what a chat turned off. */
export type ExtensionChange =
  | { kind: 'plugin'; id: string; off: boolean }
  | { kind: 'skill'; name: string; off: boolean }
  | { kind: 'server'; name: string; off: boolean };

/** What a choice did. */
export interface ChoiceAnswer {
  choices: ExtensionChoices;
  /** The running process lacks some of them: it restarts at the next message. */
  pending: boolean;
}

/** What an MCP sign-in reports (`claude mcp login`, the CLI's own flow). */
export type McpSignInEvent =
  /** The login process ended. */
  | { type: 'exited'; exitCode: number | null }
  /**
   * It ended with 0 and the chat reconnected the server: its status now (null: failed), and when
   * an open Context view may read again (a server is pending; null: not again).
   */
  | { type: 'reconnected'; status: string | null; nextInMs: number | null };

/**
 * What a chat loaded, and MCP sign-in. `view` is the call of a Context
 * panel the user opened and that is on screen: `opened` when it opens, its window comes back or a
 * turn ended, then the follow-ups `nextInMs` asks for; never from a hidden chat or another timer.
 * `files` and `openFile` only read; the others are clicks.
 */
export interface ExtensionsPort {
  /** -> `session_extensions_view(sessionId, opened)`: the answer arrives as `mcpStatusChanged`. */
  view(sessionId: SessionId, opened: boolean): Promise<Result<McpRead>>;
  /** -> `session_context_files(sessionId)`: what the settings files say; no process is asked. */
  files(sessionId: SessionId): Promise<Result<ContextFiles>>;
  /** -> `context_open_file(sessionId, path)`: where a file the CLI reported as loaded opens. */
  openFile(sessionId: SessionId, path: string): Promise<Result<ContextFile>>;
  /**
   * -> `session_mcp_enable(sessionId, server, ownSetupConfirmed)`: turns on a server that the CLI
   * keeps off for the project. Refused with `ownSetupConfirm` on the adopted default login until
   * confirmed.
   */
  enable(sessionId: SessionId, server: string, ownSetupConfirmed: boolean): Promise<Result<McpRead>>;
  /** -> `session_mcp_reconnect(sessionId, server)`. */
  reconnect(sessionId: SessionId, server: string): Promise<Result<McpRead>>;
  /**
   * -> `session_mcp_sign_in(…, 'browser', …)`: `claude mcp login <server>`; the CLI opens the
   * browser. Nothing reads or relays codes or tokens. On the adopted default login it is refused
   * (`ownSetupConfirm`) until the user confirmed that it changes their own setup.
   */
  signIn(
    sessionId: SessionId,
    server: string,
    ownSetupConfirmed: boolean,
    onEvent: (event: McpSignInEvent) => void,
  ): Promise<Result<SignInHandle>>;
  /** The fallback: the same sign-in in an embedded console (`session_mcp_sign_in(…, 'console', …)`). */
  signInConsole(
    sessionId: SessionId,
    server: string,
    ownSetupConfirmed: boolean,
    size: TerminalSize,
  ): Promise<Result<TerminalSource>>;
  /** -> `session_extensions_choose(sessionId, change)`: one per-chat choice, a click. */
  choose(sessionId: SessionId, change: ExtensionChange): Promise<Result<ChoiceAnswer>>;
  /** -> `session_extensions_reload(sessionId)`: the chat's plugins again, a click. */
  reload(sessionId: SessionId): Promise<Result<null>>;
}

/**
 * Settings, Permissions: the rules of an account's settings
 * files, and one of them taken out or put back, on a click. There is no call that adds a rule.
 */
export interface PermissionsPort {
  /** -> `permission_rules_list(profileId)`: reads files; no chat has to run. */
  list(profileId: ProfileId): Promise<Result<RulesView>>;
  /**
   * -> `permission_rule_remove(profileId, rule, ownSetupConfirmed)`: that entry of that file, if the
   * file is still what the page saw (`settingsChanged`).
   */
  remove(profileId: ProfileId, rule: RuleRef, ownSetupConfirmed: boolean): Promise<Result<RuleRemoved>>;
  /** -> `permission_rule_restore(profileId, undo, ownSetupConfirmed)`: a removal of this run back. */
  restore(profileId: ProfileId, undo: string, ownSetupConfirmed: boolean): Promise<Result<RuleRestored>>;
  /**
   * -> `tools_show_file(profileId, file)`: where the editor opens a project's file; null for the
   * account's, which the core shows in its folder.
   */
  showFile(profileId: ProfileId, file: SettingsPlace): Promise<Result<ShownFile | null>>;
}

/**
 * Attention: Windows notifications, the taskbar count and
 * the tray icon. The UI says when a chat has something to say; the core builds the text from the
 * store (the chat's name and the tool, never a command, path or prompt) and shows it only while the
 * window is not in front and with its switch on (it alone decides that). A click reaches the UI as
 * `onActivated` with the chat and the card, which only opens them: nothing here answers a card
 * (hard constraint 4).
 */
export interface AttentionPort {
  /** -> `attention_notify(kind, sessionId, requestId)`: what it did. */
  notify(kind: NotifyKind, sessionId: SessionId, requestId: RequestId | null): Promise<Result<NotifyOutcome>>;
  /**
   * -> `attention_state(needsYou, working, unsaved)`: the chats that wait, whether something works
   * and the files that are not saved, for the taskbar count, the tray icon and a quit.
   */
  state(needsYou: number, working: boolean, unsaved: number): Promise<Result<null>>;
  /** -> `attention_status()`: whether Windows shows the app's notifications. */
  status(): Promise<Result<NotificationsState>>;
  /** -> `open_windows_settings(page)`: a page of Windows' own Settings, on the user's click. */
  openSettings(page: SettingsPage): Promise<Result<null>>;
  /**
   * `attention-activated`: the user clicked a notification; without a chat it opens the Inbox.
   * Returns the unsubscribe function, as the two below do.
   */
  onActivated(
    handler: (target: { sessionId: SessionId | null; requestId: RequestId | null }) => void,
  ): () => void;
  /**
   * `limit-reset`: a limit of an account has reset (once, whatever the switch says). `notice`: the
   * UI says it, because Windows does not.
   */
  onLimitReset(handler: (reset: LimitReset) => void): () => void;
  /** `open-inbox`: Inbox in the tray menu. */
  onOpenInbox(handler: () => void): () => void;
}

/**
 * The app's own lifetime: start with Windows and the quit flow. Every quit asks the UI
 * (`onQuitRequested`), which answers at once when nothing would be lost, else says that it asks, and
 * answers with the user's click. Only that ends a chat with work, and only one that was listed.
 */
export interface LifetimePort {
  /** -> `autostart_get()`: as the system has it. */
  autostart(): Promise<Result<AutostartView>>;
  /** -> `autostart_set(on)`: the user's switch; what the system has then. */
  setAutostart(on: boolean): Promise<Result<AutostartView>>;
  /** `quit-requested`: the chats that would lose work. Returns the unsubscribe function. */
  onQuitRequested(handler: (quit: QuitRequested) => void): () => void;
  /**
   * -> `app_quit(request, answer)`: the dialog is open (`asking`), the user goes on (`cancel`), or
   * quits (`quit`, with the chats that were listed). A quit is answered with `ask` when another
   * chat works by now: nothing ended, and its list is the next question.
   */
  answerQuit(request: number, answer: QuitAnswer): Promise<Result<QuitOutcome>>;
  /** -> `app_quit_request()`: "Quit Monolith", as in the tray menu. */
  requestQuit(): Promise<Result<null>>;
}

export interface Runtime {
  /** False while the build has no session runtime: the UI says so and offers nothing. */
  readonly available: boolean;
  /**
   * `attachEvents` ends its replay with a `replayDone` event: the view applies what the
   * replay means (running, stale cards) only then, not when the call resolves.
   */
  readonly replayMarker?: boolean;
  readonly profiles: ProfilePort;
  readonly sessions: SessionPort;
  readonly trust: TrustPort;
  readonly interactions: InteractionPort;
  readonly cli: CliPort;
  readonly policy: PolicyPort;
  readonly worktrees: WorktreePort;
  readonly usage: UsagePort;
  readonly extensions: ExtensionsPort;
  readonly permissions: PermissionsPort;
  readonly attention: AttentionPort;
  readonly lifetime: LifetimePort;
}
