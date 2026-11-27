// The runtime over the desktop IPC (docs/design/session-runtime.md "IPC surface",
// docs/design/chat-structured.md 4). Session events arrive in batches on a Channel that
// exists before the command is called, so nothing that arrives early is lost; a login's
// bytes (the console fallback) arrive as raw ArrayBuffers on another, its events on a third.
//
// Every shape that may still change lives here, one place each: the identity confirm
// (`checkSignIn`), what `session_send` and the apply results mean for the chat
// (`sendResultOf`, `appliedOf`), the trust status (`trustStatusOf`) and the browser
// sign-in's events (`signInEventOf`).

import { Channel } from '@tauri-apps/api/core';
import { commands, events } from '$lib/ipc/bindings';
import type {
  CacheImpactView_Serialize,
  ChoiceView_Serialize,
  Event_Deserialize,
  ExtensionChange_Deserialize,
  LinkStarted,
  PlanLimits_Serialize,
  SendResult_Serialize,
  SettingsResult_Serialize,
  TerminalEvent_Deserialize,
  TrustStatus_Serialize,
} from '$lib/ipc/bindings';
import { choicesOf } from '$lib/chat/events/extensions';
import { optionsOf } from '$lib/chat/events/lifecycle';
import { effectiveOf, modelsOf } from '$lib/chat/models';
import type { Value } from '$lib/ipc/client';
import type {
  CacheImpact,
  ChoiceAnswer,
  EventsHandler,
  IdentityConfirm,
  InstalledPlugin,
  McpRead,
  ReloadAnswer,
  McpSignInEvent,
  LinkRun,
  Runtime,
  SignInHandle,
  SignInHandler,
  SignInMode,
  SignInRun,
  TerminalSource,
} from './ports';
import { BufferedTerminal } from './terminal';
import type {
  AccountLimits,
  Applied,
  ApplyOutcome,
  ChatSendResult,
  PolicyView,
  Result,
  SessionEvent,
  SettingsApplied,
  SignInEvent,
  TerminalEvent,
  TrustItem,
  TrustItemKind,
  TrustStatus,
} from './types';
import { DEFAULT_OPTIONS } from './types';

const fail = (message: string): Result<never> => ({
  status: 'error',
  error: { kind: 'platform', code: null, message },
});

/** Turns a thrown IPC failure into a result (typed errors arrive as results already). */
async function run<T>(call: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await call();
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/** A result's data mapped; errors pass through. */
async function map<T, U>(call: () => Promise<Result<T>>, f: (data: T) => U): Promise<Result<U>> {
  const result = await run(call);
  return result.status === 'ok' ? { status: 'ok', data: f(result.data) } : result;
}

/**
 * Follows an app event until the returned function is called (which may come before the event
 * system answered). Outside the app there is none: nothing is heard.
 */
function follow(listen: () => Promise<() => void>): () => void {
  let stop: (() => void) | null = null;
  let stopped = false;
  listen()
    .then((unlisten) => (stopped ? unlisten() : (stop = unlisten)))
    .catch(() => {});
  return () => {
    stopped = true;
    stop?.();
  };
}

/**
 * The login console fed by two channels. Writes and resizes made before the runtime
 * returned the terminal id wait for it; output that arrives before `ready()` is replay.
 */
export class ChannelTerminal {
  readonly source: BufferedTerminal;
  readonly output = new Channel<ArrayBuffer>();
  readonly events = new Channel<TerminalEvent_Deserialize>();
  /** What its sign-in reports, for whoever waits for it beside the view. */
  onSignIn: SignInHandler | null = null;
  #id: string | null = null;
  #queued: ((id: string) => void)[] = [];
  #replay: boolean;

  constructor(replay: boolean) {
    this.#replay = replay;
    this.source = new BufferedTerminal({
      write: (data) => this.#when((id) => void run(() => commands.terminalWrite(id, data))),
      resize: (cols, rows) => this.#when((id) => void run(() => commands.terminalResize(id, cols, rows))),
      close: () => this.#when((id) => void run(() => commands.terminalClose(id))),
    });
    this.output.onmessage = (chunk) => {
      if (chunk instanceof ArrayBuffer) this.source.push(chunk, this.#replay);
    };
    this.events.onmessage = (raw) => {
      this.source.emit(raw as TerminalEvent);
      const event = signInEventOf(raw as TerminalEvent);
      if (event) this.onSignIn?.(event);
    };
  }

  /** The runtime answered: the id is known and later output is live. */
  ready(id: string): TerminalSource {
    this.#id = id;
    this.source.id = id;
    this.#replay = false;
    const queued = this.#queued;
    this.#queued = [];
    for (const op of queued) op(id);
    return this.source;
  }

  #when(op: (id: string) => void): void {
    if (this.#id) op(this.#id);
    else this.#queued.push(op);
  }
}

function eventsChannel(onEvents: EventsHandler): Channel<Event_Deserialize[]> {
  const channel = new Channel<Event_Deserialize[]>();
  channel.onmessage = (batch) => {
    if (Array.isArray(batch)) onEvents(batch as SessionEvent[]);
  };
  return channel;
}

/**
 * The fingerprint of the account the user accepted (`pendingIdentity` of the
 * `identityChanged` view they confirmed): the runtime replaces the pin only when the fresh
 * check sees that same account.
 */
function acceptFingerprint(confirm: IdentityConfirm | null): string | null {
  return confirm !== null && confirm.view.signIn === 'identityChanged' ? confirm.view.pendingIdentity : null;
}

/** `session_send`'s answer as the chat needs it. */
export function sendResultOf(
  result: Pick<SendResult_Serialize, 'outcome' | 'reason'> & { itemId?: string | null },
): ChatSendResult {
  const held = result.outcome === 'held';
  return {
    queued: result.outcome === 'queued',
    held,
    reason: result.reason ?? null,
    itemId: !held && typeof result.itemId === 'string' && result.itemId !== '' ? result.itemId : null,
  };
}

export function appliedOf(value: { applied: string }): Applied {
  return value.applied === 'now' ? 'now' : 'nextStart';
}

/** A model or mode change's answer: where it applies, and the chat's stored options. */
export function applyOutcomeOf(value: { applied: string; options?: unknown }): ApplyOutcome {
  return { applied: appliedOf(value), options: optionsOf((value.options ?? null) as Value) };
}

/** `session_apply_settings`'s answer: where it applied, and what the CLI applies now. */
export function settingsAppliedOf(
  value: Pick<SettingsResult_Serialize, 'applied' | 'effective'> & { options?: unknown },
): SettingsApplied {
  return {
    applied: appliedOf(value),
    effective: effectiveOf((value.effective ?? null) as Value),
    options: optionsOf((value.options ?? null) as Value),
  };
}

const TRUST_KINDS: readonly TrustItemKind[] = [
  'hook',
  'env',
  'helper',
  'mcpServer',
  'mcpSetting',
  'plugin',
  'instructions',
  'skill',
  'agent',
  'command',
  'injected',
  'outputStyle',
  'rule',
  'workflow',
  'sessionMod',
  'unreadable',
];

/**
 * `project_trust_status`'s answer; unknown item kinds show as "other", and an item whose
 * timing is unknown counts as running now.
 */
export function trustStatusOf(status: TrustStatus_Serialize): TrustStatus {
  const items: TrustItem[] = (status.items ?? []).map((item) => ({
    kind: TRUST_KINDS.includes(item.kind as TrustItemKind) ? (item.kind as TrustItemKind) : 'other',
    name: item.name,
    detail: item.detail ?? null,
    source: item.source || null,
    warning: item.warning ?? null,
    blocking: item.blocking === true,
    applies: item.applies === 'cliTrust' ? 'cliTrust' : 'now',
    flags: Array.isArray(item.flags) ? item.flags.filter((f) => typeof f === 'string') : [],
  }));
  return {
    trusted: status.trusted,
    fingerprint: status.fingerprint,
    items,
    blocking: status.blocking === true,
    changed: !status.trusted && status.acceptedAt !== null && status.acceptedAt !== undefined,
    gateUpdated: !status.trusted && status.gateUpdated === true,
    folder: status.folder || null,
  };
}

/** A login's terminal events as a sign-in reports them (`started` is implied). */
export function signInEventOf(event: TerminalEvent): SignInEvent | null {
  switch (event.type) {
    case 'exited':
      return { type: 'exited', exitCode: event.exitCode ?? null };
    case 'signIn':
    case 'linked':
      return { type: event.type, profile: event.profile };
    case 'linkEnded':
      return { type: 'linkEnded', code: event.code, message: event.message ?? null };
    default:
      return null;
  }
}

/** The channels of a sign-in: a browser one has no output (the runtime drains and drops it). */
function signInChannels(mode: SignInMode['mode'], onEvent: SignInHandler) {
  const terminal = new ChannelTerminal(false);
  terminal.onSignIn = onEvent;
  return {
    output: terminal.output,
    events: terminal.events,
    run: (terminalId: string): SignInRun => {
      const source = terminal.ready(terminalId);
      return {
        terminal: mode === 'console' ? source : null,
        cancel: () => void run(() => commands.terminalClose(terminalId)),
      };
    },
  };
}

/** A sign-in without a console. */
const handleOf = (terminalId: string): SignInHandle => ({
  cancel: () => void run(() => commands.terminalClose(terminalId)),
});

/** The size a sign-in starts with; one in the browser has no console to size. */
const sizeOf = (mode: SignInMode) => (mode.mode === 'console' ? mode : { cols: 80, rows: 24 });

/** An Extensions view's read or an MCP click's answer. */
const mcpReadOf = (r: { asked: boolean; nextInMs?: number | null }): McpRead => ({
  asked: r.asked,
  nextInMs: typeof r.nextInMs === 'number' && r.nextInMs >= 0 ? r.nextInMs : null,
});

/** A held reload's impact (W3-02b). */
const impactOf = (c: CacheImpactView_Serialize | null | undefined): CacheImpact | null =>
  c
    ? {
        serversAdded: [...(c.serversAdded ?? [])],
        serversRemoved: [...(c.serversRemoved ?? [])],
        lspToolChange: c.lspToolChange ?? null,
      }
    : null;

/** What a choice did (W3-02b). */
const choiceOf = (r: ChoiceView_Serialize): ChoiceAnswer => ({
  applied: r.applied === 'now' || r.applied === 'held' ? r.applied : 'nextStart',
  choices: choicesOf(r.choices as unknown as Value),
  pending: r.pending,
  cacheImpact: impactOf(r.cacheImpact),
  skipped: [...r.skipped],
  mcp: r.mcp ? mcpReadOf(r.mcp) : null,
});

/** An MCP sign-in's terminal events (`started` is implied). */
export function mcpSignInEventOf(event: TerminalEvent): McpSignInEvent | null {
  if (event.type === 'exited') return { type: 'exited', exitCode: event.exitCode ?? null };
  if (event.type === 'mcpReconnected') return { type: 'reconnected', status: event.status ?? null };
  return null;
}

/** An account's plan windows as the UI reads them. */
const limitsOf = (l: PlanLimits_Serialize): AccountLimits => ({
  windows: l.windows.map(({ observedAt, ...w }) => ({ ...w, at: observedAt })),
  usingExtra: l.usingExtra,
});

/** A link's sign-in. */
async function linkRun(
  mode: SignInMode,
  onEvent: SignInHandler,
  start: (channels: ReturnType<typeof signInChannels>) => Promise<Result<LinkStarted>>,
): Promise<Result<LinkRun>> {
  const channels = signInChannels(mode.mode, onEvent);
  return map(
    () => start(channels),
    ({ linkId, terminalId }) => ({ ...channels.run(terminalId), linkId }),
  );
}

export const ipcRuntime: Runtime = {
  available: true,
  replayMarker: true,
  profiles: {
    list: () => run(() => commands.profilesList()),
    linkStart: (label, mode, onEvent) => {
      const { cols, rows } = sizeOf(mode);
      return linkRun(mode, onEvent, ({ output, events }) =>
        commands.profileLinkStart(label, mode.mode, cols, rows, output, events),
      );
    },
    linkRetry: (linkId, mode, onEvent) => {
      const { cols, rows } = sizeOf(mode);
      return linkRun(mode, onEvent, ({ output, events }) =>
        commands.profileLinkRetry(linkId, mode.mode, cols, rows, output, events),
      );
    },
    linkCancel: (linkId) => run(() => commands.profileLinkCancel(linkId)),
    linkStatus: () => run(() => commands.profileLinkStatus()),
    signIn: (profileId, mode, stopChats, onEvent) => {
      const { cols, rows } = sizeOf(mode);
      const { output, events, run: started } = signInChannels(mode.mode, onEvent);
      return map(
        () => commands.profileLoginStart(profileId, mode.mode, stopChats, cols, rows, output, events),
        started,
      );
    },
    signInAttach: async (terminalId, onEvent) => {
      const list = await run(() => commands.terminalsList());
      if (list.status === 'error') return list;
      const kind = list.data.find((t) => t.terminalId === terminalId)?.kind;
      const mode = kind?.type === 'login' ? kind.mode : 'browser';
      const { output, events, run: started } = signInChannels(mode, onEvent);
      return map(
        () => commands.terminalAttach(terminalId, output, events),
        (info) => started(info.terminalId),
      );
    },
    checkSignIn: (profileId, confirm) =>
      run(() => commands.profileCheckSignIn(profileId, acceptFingerprint(confirm))),
    rename: (profileId, label) => run(() => commands.profileRename(profileId, label)),
    logout: (profileId, stopChats) => run(() => commands.profileLogout(profileId, stopChats)),
    remove: (profileId, stopChats) => run(() => commands.profileRemove(profileId, stopChats)),
    models: (profileId) =>
      map(
        () => commands.profileModels(profileId),
        (catalog) => modelsOf(catalog.models as unknown as Value),
      ),
    projectAccounts: () => run(() => commands.projectAccounts()),
    continueSet: (profileId, targetId, on) => run(() => commands.accountContinueSet(profileId, targetId, on)),
    onChanged: (handler) =>
      follow(() => events.accountChanged.listen((event) => handler(event.payload.profileId))),
  },
  sessions: {
    start: (projectId, profileId, options, onEvents, worktreeId, handoffFrom) =>
      map(
        () =>
          commands.sessionStart(
            projectId,
            profileId,
            options,
            worktreeId ?? null,
            handoffFrom ?? null,
            eventsChannel(onEvents),
          ),
        (started) => ({ sessionId: started.sessionId, setup: started.setup }),
      ),
    send: (sessionId, message) => map(() => commands.sessionSend(sessionId, message), sendResultOf),
    interrupt: (sessionId) => run(() => commands.sessionInterrupt(sessionId)),
    stop: (sessionId, force) => run(() => commands.sessionStop(sessionId, force === true)),
    setModel: (sessionId, model) => map(() => commands.sessionSetModel(sessionId, model), applyOutcomeOf),
    setPermissionMode: (sessionId, mode) =>
      map(() => commands.sessionSetPermissionMode(sessionId, mode), applyOutcomeOf),
    options: (sessionId) =>
      map(
        () => commands.sessionOptions(sessionId),
        (o) => optionsOf(o as unknown as Value) ?? { ...DEFAULT_OPTIONS },
      ),
    setBypassOptIn: (sessionId, on) => run(() => commands.sessionSetBypassOptIn(sessionId, on)),
    applySettings: (sessionId, settings) =>
      map(
        () =>
          commands.sessionApplySettings(sessionId, {
            effort: settings.effort,
            ultracode: settings.ultracode,
          }),
        settingsAppliedOf,
      ),
    attachEvents: (sessionId, afterSeq, onEvents) =>
      run(() => commands.sessionAttachEvents(sessionId, afterSeq, eventsChannel(onEvents))),
    rename: (sessionId, title) => run(() => commands.chatRename(sessionId, title)),
    removeFolder: (sessionId, folder) => run(() => commands.sessionRemoveFolder(sessionId, folder)),
    idleChats: (profileId) => run(() => commands.profileIdleChats(profileId)),
    stopIdle: (profileId, sessionIds) => run(() => commands.profileStopIdleChats(profileId, sessionIds)),
    stopTask: (sessionId, taskId) => run(() => commands.sessionStopTask(sessionId, taskId)),
    background: (sessionId, toolUseId) => run(() => commands.sessionBackground(sessionId, toolUseId)),
    taskOutput: (sessionId, taskId, visible) =>
      run(() => commands.sessionTaskOutput(sessionId, taskId, visible)),
    cancelQueued: (sessionId, itemId) => run(() => commands.sessionCancelQueued(sessionId, itemId)),
    sendNow: (sessionId, itemId) => map(() => commands.sessionSendNow(sessionId, itemId), sendResultOf),
    archive: (sessionId, archived) => run(() => commands.sessionArchive(sessionId, archived)),
    remove: (sessionId) => run(() => commands.sessionDelete(sessionId)),
    exportMarkdown: (sessionId) => run(() => commands.sessionExportMarkdown(sessionId)),
    thumbnail: (sessionId, hash) => run(() => commands.attachmentThumbnail(sessionId, hash)),
    terminalCommand: (sessionId) => run(() => commands.sessionTerminalCommand(sessionId)),
    branch: (sessionId, fromItem, onEvents) =>
      map(
        () => commands.sessionBranch(sessionId, fromItem, eventsChannel(onEvents)),
        (started) => ({ sessionId: started.sessionId }),
      ),
    continuePreview: (sessionId, target) => run(() => commands.sessionContinuePreview(sessionId, target)),
    continueIn: (sessionId, target, token) => run(() => commands.sessionContinue(sessionId, target, token)),
    continueUndo: (sessionId) => run(() => commands.sessionContinueUndo(sessionId)),
    handOffDraft: (sessionId, target) => run(() => commands.sessionHandoffDraft(sessionId, target)),
    lineage: (sessionId) => run(() => commands.sessionLineage(sessionId)),
    lineageEvents: (sessionId, parentId, afterSeq) =>
      run(() => commands.sessionLineageEvents(sessionId, parentId, afterSeq)),
  },
  trust: {
    status: (projectId, sessionId, worktreeId) =>
      map(() => commands.projectTrustStatus(projectId, sessionId ?? null, worktreeId ?? null), trustStatusOf),
    accept: (projectId, fingerprint, sessionId, worktreeId) =>
      map(
        () => commands.projectTrustAccept(projectId, fingerprint, sessionId ?? null, worktreeId ?? null),
        trustStatusOf,
      ),
    revoke: (projectId) =>
      map(
        () => commands.projectTrustRevoke(projectId),
        () => null,
      ),
  },
  interactions: {
    open: (sessionId) => run(() => commands.interactionsOpen(sessionId)),
    answer: (requestId, answer) => run(() => commands.interactionAnswer(requestId, answer)),
  },
  cli: {
    status: () => run(() => commands.cliStatus()),
    runtime: () => run(() => commands.runtimeStatus()),
  },
  policy: {
    view: (profileId, projectId) => run(() => commands.policyView(profileId, projectId)),
    onChanged: (handler) =>
      follow(() => events.policyChanged.listen((event) => handler(event.payload.view as PolicyView))),
  },
  worktrees: {
    plan: (projectId, repo) => run(() => commands.worktreePlan(projectId, repo)),
    create: (projectId, repo, branch, base, hooks) =>
      run(() => commands.worktreeCreate(projectId, repo, branch, base, hooks)),
    list: (projectId) => run(() => commands.worktreeList(projectId)),
    removalCheck: (worktreeId) => run(() => commands.worktreeRemovalCheck(worktreeId)),
    remove: (worktreeId, confirmed) => run(() => commands.worktreeRemove(worktreeId, confirmed)),
    openFolder: (worktreeId) => run(() => commands.worktreeOpenFolder(worktreeId)),
  },
  extensions: {
    view: (sessionId, opened) => map(() => commands.sessionExtensionsView(sessionId, opened), mcpReadOf),
    toggle: (sessionId, server, enabled, ownSetupConfirmed) =>
      map(() => commands.sessionMcpToggle(sessionId, server, enabled, ownSetupConfirmed), choiceOf),
    reconnect: (sessionId, server) => map(() => commands.sessionMcpReconnect(sessionId, server), mcpReadOf),
    signIn: (sessionId, server, ownSetupConfirmed, onEvent) => {
      // A browser sign-in: no output is read (it is drained and dropped by the runtime).
      const output = new Channel<ArrayBuffer>();
      const events = new Channel<TerminalEvent_Deserialize>();
      events.onmessage = (raw) => {
        const event = mcpSignInEventOf(raw as TerminalEvent);
        if (event) onEvent(event);
      };
      return map(
        () =>
          commands.sessionMcpSignIn(sessionId, server, ownSetupConfirmed, 'browser', 80, 24, output, events),
        handleOf,
      );
    },
    signInConsole: async (sessionId, server, ownSetupConfirmed, size) => {
      const terminal = new ChannelTerminal(false);
      const result = await run(() =>
        commands.sessionMcpSignIn(
          sessionId,
          server,
          ownSetupConfirmed,
          'console',
          size.cols,
          size.rows,
          terminal.output,
          terminal.events,
        ),
      );
      if (result.status === 'error') return result;
      return { status: 'ok', data: terminal.ready(result.data) };
    },
    choose: (sessionId, change) =>
      map(() => commands.sessionExtensionsChoose(sessionId, change as ExtensionChange_Deserialize), choiceOf),
    plugins: (sessionId) =>
      map(
        () => commands.sessionExtensionsPlugins(sessionId),
        (list): InstalledPlugin[] =>
          list.map((p) => ({
            id: p.id,
            name: p.name,
            scope: p.scope ?? null,
            version: p.version ?? null,
            enabled: p.enabled,
            errors: p.errors,
          })),
      ),
    reload: (sessionId, what, hold) =>
      map(
        () => commands.sessionExtensionsReload(sessionId, what, hold),
        (r): ReloadAnswer => ({
          held: r.held,
          cacheImpact: impactOf(r.cacheImpact),
          errorCount: r.errorCount,
        }),
      ),
    restart: (sessionId) => run(() => commands.sessionExtensionsRestart(sessionId)),
  },
  usage: {
    view: (sessionId) =>
      map(
        () => commands.sessionUsageView(sessionId),
        (r) => r.asked,
      ),
    limits: () =>
      map(
        () => commands.profilesLimits(),
        (all) => Object.fromEntries(Object.entries(all).map(([id, limits]) => [id, limitsOf(limits)])),
      ),
    refresh: (profileIds) => run(() => commands.profilesLimitsRefresh([...profileIds])),
    check: (profileId) => map(() => commands.profileLimitsCheck(profileId), limitsOf),
    onChanged: (handler) =>
      follow(() => events.limitsChanged.listen((event) => handler(event.payload.profileId))),
  },
  permissions: {
    list: (profileId) => run(() => commands.permissionRulesList(profileId)),
    remove: (profileId, rule, confirmed) =>
      run(() => commands.permissionRuleRemove(profileId, rule, confirmed)),
    restore: (profileId, undo, confirmed) =>
      run(() => commands.permissionRuleRestore(profileId, undo, confirmed)),
    showFile: (profileId, file) => run(() => commands.toolsShowFile(profileId, file)),
  },
  // W3-11, AI-4: notifications, the taskbar count and the tray icon; a click only opens the chat,
  // the card or the Inbox.
  attention: {
    notify: (kind, sessionId, requestId) => run(() => commands.attentionNotify(kind, sessionId, requestId)),
    state: (needsYou, working, unsaved) => run(() => commands.attentionState(needsYou, working, unsaved)),
    status: () =>
      map(
        () => commands.attentionStatus(),
        (r) => r.notifications,
      ),
    openSettings: (page) => run(() => commands.openWindowsSettings(page)),
    onActivated: (handler) =>
      follow(() =>
        events.attentionActivated.listen((event) =>
          handler({
            sessionId: event.payload.sessionId ?? null,
            requestId: event.payload.requestId ?? null,
          }),
        ),
      ),
    onLimitReset: (handler) =>
      follow(() =>
        events.limitReset.listen(({ payload }) =>
          handler({
            profileId: payload.profileId,
            label: payload.label,
            window: payload.window ?? null,
            sessionId: payload.sessionId ?? null,
            notice: payload.notice,
          }),
        ),
      ),
    onOpenInbox: (handler) => follow(() => events.openInbox.listen(() => handler())),
  },
  // AI-4 (ADR 0027): start with Windows and the quit flow.
  lifetime: {
    autostart: () => run(() => commands.autostartGet()),
    setAutostart: (on) => run(() => commands.autostartSet(on)),
    onQuitRequested: (handler) =>
      follow(() => events.quitRequested.listen((event) => handler(event.payload))),
    answerQuit: (request, answer) => run(() => commands.appQuit(request, answer)),
    requestQuit: () => run(() => commands.appQuitRequest()),
  },
};
