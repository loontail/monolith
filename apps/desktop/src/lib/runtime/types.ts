// Types of the session runtime's IPC surface (docs/design/session-runtime.md), from the
// generated bindings. The UI uses the `_Serialize` shapes (what the core sends); the few
// local additions are marked and disappear when the generator emits them.

import type {
  AccountMeta_Serialize,
  AccountSettings_Serialize,
  AutostartView_Serialize,
  FolderRule_Serialize,
  TerminalCommand_Serialize,
  CliInfo_Serialize,
  CommandError_Serialize,
  DefaultLoginView_Serialize,
  Event_Serialize,
  InstallCandidate_Serialize,
  InteractionAnswer_Serialize,
  InteractionOption_Serialize,
  InteractionRequest_Serialize,
  LimitReset_Serialize,
  LineagePage_Serialize,
  PermissionRule_Serialize,
  PermissionRules_Serialize,
  PolicyView_Serialize,
  ProfileFeature,
  ProfileFeatures_Serialize,
  ProfileView_Serialize,
  RuntimeStatus_Serialize,
  RuntimeWarning_Serialize,
  TerminalEvent_Serialize,
  BaseOption_Serialize,
  ForeignWorktree_Serialize,
  RemovalCheck_Serialize,
  RemovalItem_Serialize,
  RuleDescription_Serialize,
  SettingsError_Serialize,
  WorktreeCreated_Serialize,
  WorktreePlan_Serialize,
  Worktree_Serialize,
} from '$lib/ipc/bindings';

export type {
  AccountKind,
  ProjectDefault,
  Shell,
  ShellCommand,
  BackgroundResult,
  Busy,
  BusySession,
  BypassResult,
  CommandErrorKind,
  EventKind,
  EventSource,
  ForkKind,
  IdleChat,
  InteractionKind,
  LineageLink,
  NotificationsState,
  NotifyKind,
  NotifyOutcome,
  OptionKind,
  PolicyEffect,
  PolicyKey,
  PolicyNote,
  PolicyProblem,
  PolicySource,
  PolicySourceKind,
  ProfileId,
  ProjectId,
  QuitAnswer,
  QuitOutcome,
  QuitRequested,
  RequestId,
  SendKind,
  SessionId,
  SessionStatus,
  SettingsPage,
  SignInState,
  StopIdleResult,
  StopResult,
  TaskOutputView,
  TerminalInfo,
  TerminalKind,
  Timestamp,
  CheckState,
  HookView,
  PortRange,
  RemovalDone,
  RuleBehavior,
  RuleEditability,
  WorkspaceDirectory,
  WorktreeId,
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
/** One page of a parent's events above a branch's divider (W3-12). */
export type LineagePage = LineagePage_Serialize;
export type CliInfo = CliInfo_Serialize;
export type InstallCandidate = InstallCandidate_Serialize;
export type RuntimeStatus = RuntimeStatus_Serialize;
export type RuntimeWarning = RuntimeWarning_Serialize;
/** The managed policy of a profile, and of a project folder when `projectId` is set
 * (docs/design/policy.md): key names, sources and effects, never values. */
export type PolicyView = PolicyView_Serialize;
/** A git worktree Monolith created for chats (docs/design/worktrees.md); removed ones keep
 * their row (`removedAt`) so their chats still show the branch. */
export type Worktree = Worktree_Serialize;
/** What "New chat in a worktree" would do in a project (a read: no hook runs). */
export type WorktreePlan = WorktreePlan_Serialize;
export type WorktreeBase = BaseOption_Serialize;
/** A worktree the CLI made itself (its `worktrees` folder): listed, never touched. */
export type ForeignWorktree = ForeignWorktree_Serialize;
export type WorktreeCreated = WorktreeCreated_Serialize;
export type { WorktreeBranch } from '$lib/ipc/bindings';
/** The BG-56 checks before "Remove worktree…". */
export type RemovalCheck = RemovalCheck_Serialize;
export type RemovalItem = RemovalItem_Serialize;

/**
 * The permission rules a chat's CLI applies (`list_permission_rules`, W3-07;
 * docs/design/permissions.md): read-only, never written by Monolith (L2). A rule's text is
 * verbatim and may hold hidden characters: show it through VisibleText.
 */
export type PermissionRules = PermissionRules_Serialize;
export type PermissionRule = PermissionRule_Serialize;
export type RuleDescription = RuleDescription_Serialize;
/** A settings file the CLI skipped (its rules are not in effect). */
export type SettingsFileError = SettingsError_Serialize;

/** "Open when Windows starts" as the system has it (ADR 0027). */
export type AutostartView = AutostartView_Serialize;
/** A limit of an account has reset; it names that account only (C5). */
export type LimitReset = LimitReset_Serialize;

/**
 * Per-chat accounts (docs/design/accounts.md, W3-04). What Monolith knows about an account
 * besides its sign-in: the plan its CLI reported and the kind the user confirmed. Never an
 * e-mail, an organization name or usage.
 */
export type AccountMeta = AccountMeta_Serialize;
export const NO_ACCOUNT_META: AccountMeta = { plan: null, planAt: null, kind: null, zdr: null, hipaa: null };
/** The switches the user turned on for an account (W3-01c: "Show Claude's checklist"). */
export type ProfileFeatures = ProfileFeatures_Serialize;
export type { ProfileFeature };
export const NO_PROFILE_FEATURES: ProfileFeatures = { checklist: false };
/** A folder rule: new chats in a matching folder start with its account. */
export type FolderRule = FolderRule_Serialize;
/** The folder rules and the project defaults the user set. */
export type AccountSettings = AccountSettings_Serialize;
export const NO_ACCOUNT_SETTINGS: AccountSettings = { rules: [], projectDefaults: [] };
/** "Continue in a terminal…": the command lines and whether Monolith holds the chat. */
export type TerminalCommand = TerminalCommand_Serialize;

// ---------------------------------------------------------------------------------------
// The structured transport (docs/design/chat-structured.md 4), as the UI uses it.
// $lib/runtime/ipc maps the generated bindings onto these, one place each.

/**
 * Permission modes every chat may use. `auto` is the CLI's own classifier mode (only for
 * models that support it). Never `dontAsk` (it denies instead of asking). Bypass is not
 * one of them: see `ChatMode`.
 */
export type PermissionMode = 'default' | 'acceptEdits' | 'plan' | 'auto';
export const PERMISSION_MODES: readonly PermissionMode[] = ['default', 'acceptEdits', 'plan', 'auto'];

/**
 * Bypass permissions (brief 3.7, ADR 0011): only for a chat the user opted in through
 * Monolith's dialog, in any folder, where policy allows; the runtime checks all of it.
 */
export const BYPASS_MODE = 'bypassPermissions';
/** A chat's pick: one of the permission modes, or Bypass for an opted-in chat. */
export type ChatMode = PermissionMode | typeof BYPASS_MODE;
export const CHAT_MODES: readonly ChatMode[] = [...PERMISSION_MODES, BYPASS_MODE];

/** `--effort` levels (B2 CLI-14); null is the model's own default. */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** What a chat starts (or resumes) with; null leaves the CLI's default. */
export interface ChatOptions {
  /** A value of the CLI's model catalog (`fable`, `opus`, an id); null is the account's default. */
  model: string | null;
  permissionMode: ChatMode | null;
  effort: Effort | null;
  /** Ultracode on (null and false: off). */
  ultracode: boolean | null;
  /**
   * The chat's Folders: passed as `--add-dir` on every start (W2-06); added only from the
   * user's answer on an "Add this folder to the chat" card, removed only by the user.
   */
  addDirs?: string[] | null;
}

export const DEFAULT_OPTIONS: Readonly<ChatOptions> = Object.freeze({
  model: null,
  permissionMode: null,
  effort: null,
  ultracode: null,
});

/** One model the CLI offers (`initialize.models`, as the runtime cleaned it). */
export interface ModelInfo {
  /** What `--model` takes (`default`, `fable`, an alias or a full id). */
  value: string;
  resolvedModel: string | null;
  displayName: string | null;
  description: string | null;
  supportsEffort: boolean;
  supportedEffortLevels: Effort[];
  supportsAdaptiveThinking: boolean;
  supportsFastMode: boolean;
  supportsAutoMode: boolean;
}

/** The effort a chat's CLI reports it applies (`get_settings`). */
export interface EffectiveSettings {
  /** A level, `ultracode` (xhigh plus Ultracode), or null when the CLI did not say. */
  effort: Effort | 'ultracode' | null;
  /** Ultracode is on (asked for and available). */
  ultracode: boolean | null;
  /** The running model has Ultracode; false: a request for it stays off (V1 F8). Unknown without it. */
  ultracodeAvailable?: boolean | null;
}

/**
 * One plan window as a chat of the account reported it (W3-05): a `rate_limit_event`, or
 * the answer to "Check plan usage". It only informs: nothing picks an account from it (C5).
 */
export interface PlanWindow {
  /** The CLI's window: "five_hour", "seven_day", "seven_day_opus", …, "model_scoped". */
  window: string;
  /** The display name of a model-scoped window. */
  label: string | null;
  /** 0-100; null where the CLI did not say (an allowed window carries none). */
  usedPercent: number | null;
  /** When the window resets (ms). */
  resetsAt: number | null;
  /** "allowed", "allowed_warning", "rejected"; null from "Check plan usage". */
  status: string | null;
  /** When it was reported (ms). */
  at: number;
}

/** The effort settings the user picked for a chat: always both (the CLI wants both). */
export interface EffortSettings {
  effort: Effort | null;
  ultracode: boolean;
}

/** Where an effort change took effect, and what the CLI applies after it. */
export interface SettingsApplied {
  applied: Applied;
  effective: EffectiveSettings | null;
  /** The chat's stored options after the call (null from a runtime that does not say). */
  options: ChatOptions | null;
}

/** One attachment of a message the user sends (images go as content blocks). */
export interface OutgoingAttachment {
  name: string;
  mediaType: string;
  dataBase64: string;
}

export interface OutgoingMessage {
  text: string;
  attachments: OutgoingAttachment[];
}

/** What `session_send` returns, as the chat needs it. */
export interface ChatSendResult {
  /** Sent while a turn runs or a card is open: the CLI takes it after the turn. */
  queued: boolean;
  /** Not written (`held`, an internal error): the text goes back to the draft. */
  held: boolean;
  reason: string | null;
  /** The item id of the message's `userPrompt`: the bubble is confirmed by it (W2-07a). */
  itemId: string | null;
}

/** When a model or mode change applies: the running process took it, or the next start. */
export type Applied = 'now' | 'nextStart';

/**
 * What a model or mode change did: where it applies, and the chat's stored options after it
 * (the runtime stores a change only where it runs now or applies at the next start; null
 * from a runtime that does not say).
 */
export interface ApplyOutcome {
  applied: Applied;
  options: ChatOptions | null;
}

/** One thing a folder runs or loads (the trust gate, chat-structured.md 1). */
export type TrustItemKind =
  | 'hook'
  | 'env'
  | 'helper'
  | 'mcpServer'
  | 'mcpSetting'
  | 'plugin'
  | 'instructions'
  | 'skill'
  | 'agent'
  | 'command'
  /** A command a skill or command file runs while it renders, without asking. */
  | 'injected'
  | 'outputStyle'
  | 'rule'
  | 'workflow'
  /** A mod in the chat's own mods folder, loaded when the chat resumes. */
  | 'sessionMod'
  | 'unreadable'
  | 'other';

/**
 * When an item applies (amendments 4.4): `now` in chats without any trust, or `cliTrust`
 * only once Claude Code itself trusts the folder (for example from a terminal session).
 */
export type TrustApplies = 'now' | 'cliTrust';

export interface TrustItem {
  kind: TrustItemKind;
  /** The hook event, variable name, server or plugin name, or file name. */
  name: string;
  /** What runs (a command line or URL, a skill's settings); never a variable's value. */
  detail: string | null;
  /** The file or folder it comes from, relative to the project folder. */
  source: string | null;
  /** `sessionStart`, `providerOverride` or `credentials`. */
  warning: string | null;
  /** Chats cannot run in this folder while it is there. */
  blocking: boolean;
  applies: TrustApplies;
  /**
   * `parent`, `nested`, `symlink`, `hooks`, `allowedTools`, `injected`, `contextFork`,
   * `mcpServers`, `permissionMode`, `agent`, `headersHelper`, `off`, `tooLarge`,
   * `badHeader`, `unreadable`, `protected`, `truncated`.
   */
  flags: string[];
}

export interface TrustStatus {
  trusted: boolean;
  fingerprint: string;
  items: TrustItem[];
  /** Something in the folder refuses chats whatever is trusted (a project apiKeyHelper). */
  blocking: boolean;
  /** The folder was trusted before, for something else: what it runs changed. */
  changed: boolean;
  /** Trusted under an older gate: Monolith checks more now and asks once more. */
  gateUpdated: boolean;
  /** The inspected folder. */
  folder: string | null;
}

/** What the browser sign-in (`claude auth login` without a console) reports. */
export type SignInEvent =
  /** The login process ended. */
  | { type: 'exited'; exitCode: number | null }
  /** The sign-in check that runs after the login ended. */
  | { type: 'signIn'; profile: ProfileView };
