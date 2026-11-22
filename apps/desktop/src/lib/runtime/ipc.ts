// The session runtime over the desktop IPC (docs/design/session-runtime.md "IPC surface").
// Terminal bytes arrive on a Channel as raw ArrayBuffers (`InvokeResponseBody::Raw`),
// session events in batches on another; both channels exist before the command is called
// so nothing that arrives early is lost.
//
// The adapters for what task/p2-runtime-fixes changes live here, one place each: the
// identity confirm (`checkSignIn`), write chunking and size clamps (BufferedTerminal).
//
// TRANSITIONAL (task/p2-structured, ADR 0008): chats run on the structured transport and
// have no terminal. Until the chat UI replaces these ports, `sessions.start` passes no
// options and hands back a terminal that is never fed, `resume` re-attaches the events
// (the next message resumes the conversation), `sendText` sends a text-only message, and
// the sign-in keeps the console mode.

import { Channel } from '@tauri-apps/api/core';
import { commands } from '$lib/ipc/bindings';
import type { Event_Deserialize, TerminalEvent_Deserialize } from '$lib/ipc/bindings';
import type { EventsHandler, IdentityConfirm, Runtime, StartedSession, TerminalSource } from './ports';
import { BufferedTerminal } from './terminal';
import type { Result, SessionEvent, TerminalEvent } from './types';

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

/**
 * A terminal fed by two channels. Writes and resizes made before the runtime returned the
 * terminal id wait for it; output that arrives before `live()` is marked as replay.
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

export const ipcRuntime: Runtime = {
  available: true,
  profiles: {
    list: () => run(() => commands.profilesList()),
    create: (label, color) => run(() => commands.profileCreate(label, color)),
    loginStart: async (profileId, size) => {
      const terminal = new ChannelTerminal(false);
      const result = await run(() =>
        commands.profileLoginStart(
          profileId,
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
    start: async (projectId, profileId, _size, onEvents) => {
      const terminal = new ChannelTerminal(false);
      const options = { model: null, permissionMode: null, effort: null };
      const result = await run(() =>
        commands.sessionStart(projectId, profileId, options, eventsChannel(onEvents)),
      );
      if (result.status === 'error') return result;
      const started: StartedSession = { sessionId: result.data.sessionId, terminal: terminal.ready('') };
      return { status: 'ok', data: started };
    },
    resume: async (sessionId, _size, onEvents) => {
      const terminal = new ChannelTerminal(false);
      const result = await run(() => commands.sessionAttachEvents(sessionId, 0, eventsChannel(onEvents)));
      if (result.status === 'error') return result;
      return { status: 'ok', data: { sessionId, terminal: terminal.ready('') } };
    },
    terminals: () => run(() => commands.terminalsList()),
    attachTerminal: async (terminalId) => {
      // Everything before the command returns is the replayed ring (at most 2 MiB).
      const terminal = new ChannelTerminal(true);
      const result = await run(() => commands.terminalAttach(terminalId, terminal.output, terminal.events));
      if (result.status === 'error') return result;
      return { status: 'ok', data: terminal.ready(result.data.terminalId) };
    },
    attachEvents: (sessionId, afterSeq, onEvents) =>
      run(() => commands.sessionAttachEvents(sessionId, afterSeq, eventsChannel(onEvents))),
    sendText: (sessionId, text) => run(() => commands.sessionSend(sessionId, { text, attachments: [] })),
    interrupt: (sessionId) => run(() => commands.sessionInterrupt(sessionId)),
    stop: (sessionId, force) => run(() => commands.sessionStop(sessionId, force)),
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
