// The runtime over the desktop IPC (docs/design/session-runtime.md "IPC surface",
// docs/design/chat-structured.md 4). Session events arrive in batches on a Channel that
// exists before the command is called, so nothing that arrives early is lost; the login
// console's bytes arrive as raw ArrayBuffers on another.
//
// Every shape that may still change lives here, one place each: the identity confirm
// (`checkSignIn`), the structured commands (`structured`), what `session_send` and
// `project_trust_status` return (`sendResultOf`, `trustStatusOf`).

import { Channel } from '@tauri-apps/api/core';
import { commands } from '$lib/ipc/bindings';
import { pendingCommand } from '$lib/ipc/client';
import type { Event_Deserialize, TerminalEvent_Deserialize, Value } from '$lib/ipc/bindings';
import type { EventsHandler, IdentityConfirm, Runtime, SignInHandle, TerminalSource } from './ports';
import { BufferedTerminal } from './terminal';
import type {
  ChatSendResult,
  CommandError,
  Result,
  SessionEvent,
  SignInEvent,
  TerminalEvent,
  TrustItem,
  TrustItemKind,
  TrustStatus,
} from './types';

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

function commandError(e: unknown): CommandError {
  if (e !== null && typeof e === 'object' && 'kind' in e && 'message' in e) {
    const err = e as { kind: CommandError['kind']; code?: string | null; message: unknown };
    return { kind: err.kind, code: err.code ?? null, message: String(err.message) };
  }
  return { kind: 'platform', code: null, message: e instanceof Error ? e.message : String(e) };
}

/**
 * A command of the structured transport, by its spec name (chat-structured.md 4), until
 * the generated bindings carry it. Typed errors come back as `CommandError` results.
 */
async function structured<T>(command: string, args: Record<string, unknown>): Promise<Result<T>> {
  try {
    return { status: 'ok', data: await pendingCommand<T>(command, args) };
  } catch (e) {
    return { status: 'error', error: commandError(e) };
  }
}

/**
 * The login console fed by two channels. Writes and resizes made before the runtime
 * returned the terminal id wait for it; output that arrives before `ready()` is replay.
 */
class ChannelTerminal {
  readonly source: BufferedTerminal;
  readonly output = new Channel<ArrayBuffer>();
  readonly events = new Channel<TerminalEvent_Deserialize>();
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
    this.events.onmessage = (event) => this.source.emit(event as TerminalEvent);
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

type Obj = Record<string, Value>;
const obj = (v: unknown): Obj | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
const str = (v: Value | undefined): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** `session_send`'s answer, read tolerantly (an id, queued, resumed). */
export function sendResultOf(value: unknown): ChatSendResult {
  const v = obj(value) ?? {};
  return {
    itemId: str(v.itemId) ?? str(v.messageId),
    queued: v.queued === true || v.outcome === 'queued',
    resumed: v.resumed === true,
  };
}

const TRUST_KINDS: readonly TrustItemKind[] = ['hook', 'env', 'mcpServer', 'plugin', 'claudeMd', 'settings'];

/** `project_trust_status`'s answer, read tolerantly; unknown item kinds show as "other". */
export function trustStatusOf(value: unknown): TrustStatus {
  const v = obj(value) ?? {};
  const items: TrustItem[] = (Array.isArray(v.items) ? v.items : []).flatMap((raw) => {
    const item = obj(raw);
    if (!item) return [];
    const kind = str(item.kind);
    return [
      {
        kind: TRUST_KINDS.includes(kind as TrustItemKind) ? (kind as TrustItemKind) : 'other',
        name: str(item.name) ?? str(item.label) ?? kind ?? '',
        detail: str(item.detail) ?? str(item.command),
        source: str(item.source) ?? str(item.file),
      },
    ];
  });
  return {
    trusted: v.trusted === true,
    fingerprint: str(v.fingerprint) ?? '',
    items,
    changed: v.changed === true || str(v.previousFingerprint) !== null,
  };
}

/** The browser sign-in's events, read tolerantly. */
function signInEventOf(value: unknown): SignInEvent | null {
  const v = obj(value);
  switch (v?.type) {
    case 'needsConsole':
      return { type: 'needsConsole', reason: str(v.reason) };
    case 'exited':
      return { type: 'exited', exitCode: typeof v.exitCode === 'number' ? v.exitCode : null };
    case 'signIn':
      return obj(v.profile) ? { type: 'signIn', profile: v.profile as never } : null;
    default:
      return null;
  }
}

export const ipcRuntime: Runtime = {
  available: true,
  profiles: {
    list: () => run(() => commands.profilesList()),
    create: (label, color) => run(() => commands.profileCreate(label, color)),
    signIn: async (profileId, onEvent) => {
      const events = new Channel<unknown>();
      events.onmessage = (raw) => {
        const event = signInEventOf(raw);
        if (event) onEvent(event);
      };
      const result = await structured<string>('profile_login_browser_start', { profileId, onEvents: events });
      if (result.status === 'error') return result;
      const loginId = result.data;
      const handle: SignInHandle = {
        cancel: () => void structured<null>('profile_login_cancel', { loginId }),
      };
      return { status: 'ok', data: handle };
    },
    loginStart: async (profileId, size) => {
      const terminal = new ChannelTerminal(false);
      const result = await run(() =>
        commands.profileLoginStart(profileId, size.cols, size.rows, terminal.output, terminal.events),
      );
      if (result.status === 'error') return result;
      return { status: 'ok', data: terminal.ready(result.data) };
    },
    loginAttach: async (terminalId) => {
      const terminal = new ChannelTerminal(false);
      const result = await run(() => commands.terminalAttach(terminalId, terminal.output, terminal.events));
      if (result.status === 'error') return result;
      return { status: 'ok', data: terminal.ready(result.data.terminalId) };
    },
    checkSignIn: (profileId, confirm) =>
      run(() => commands.profileCheckSignIn(profileId, acceptFingerprint(confirm))),
    adoptDefaultDetect: () => run(() => commands.profileAdoptDefaultDetect()),
    adoptDefault: (label, color) => run(() => commands.profileAdoptDefault(label, color)),
    update: (profileId, label, color) => run(() => commands.profileUpdate(profileId, label, color)),
    logout: (profileId) => run(() => commands.profileLogout(profileId)),
    remove: (profileId) => run(() => commands.profileRemove(profileId)),
  },
  sessions: {
    start: (projectId, profileId, options, onEvents) =>
      structured<{ sessionId: string }>('session_start', {
        projectId,
        profileId,
        options,
        onEvents: eventsChannel(onEvents),
      }),
    send: async (sessionId, message) => {
      const result = await structured<unknown>('session_send', { sessionId, message });
      return result.status === 'ok' ? { status: 'ok', data: sendResultOf(result.data) } : result;
    },
    interrupt: (sessionId) => run(() => commands.sessionInterrupt(sessionId)),
    stop: async (sessionId) => {
      const result = await structured<unknown>('session_stop', { sessionId, force: false });
      return result.status === 'ok' ? { status: 'ok', data: null } : result;
    },
    resume: (sessionId, options) => structured<null>('session_resume', { sessionId, options }),
    setModel: (sessionId, model) => structured<null>('session_set_model', { sessionId, model }),
    setPermissionMode: (sessionId, mode) =>
      structured<null>('session_set_permission_mode', { sessionId, mode }),
    attachEvents: (sessionId, afterSeq, onEvents) =>
      run(() => commands.sessionAttachEvents(sessionId, afterSeq, eventsChannel(onEvents))),
    rename: (sessionId, title) => structured<null>('chat_rename', { sessionId, title }),
  },
  trust: {
    status: async (projectId) => {
      const result = await structured<unknown>('project_trust_status', { projectId });
      return result.status === 'ok' ? { status: 'ok', data: trustStatusOf(result.data) } : result;
    },
    accept: (projectId, fingerprint) => structured<null>('project_trust_accept', { projectId, fingerprint }),
  },
  interactions: {
    open: (sessionId) => run(() => commands.interactionsOpen(sessionId)),
    answer: (requestId, answer) => run(() => commands.interactionAnswer(requestId, answer)),
  },
  cli: {
    status: () => run(() => commands.cliStatus()),
    runtime: () => run(() => commands.runtimeStatus()),
  },
};
