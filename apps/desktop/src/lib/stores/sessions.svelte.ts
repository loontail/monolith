// Running chats: their terminal, live status and title, the timeline, the interaction
// cards and the composer (docs/design/ui-sessions.md 3-5). Every call that reaches a PTY is
// a method the UI calls from a user action (Enter, a click); nothing here sends, retries
// or answers on its own (hard constraint 4). Events from the runtime only update what the
// UI shows (constraint 11).

import { SvelteMap } from 'svelte/reactivity';
import type { Value } from '$lib/ipc/client';
import type { CardStatus } from '$lib/cards/model';
import { composerOutcome, type ComposerOutcome } from '$lib/sessions/composer';
import { releaseView } from '$lib/terminal/registry';
import { call } from '$lib/runtime';
import type { Runtime, StartedSession, TerminalSize, TerminalSource } from '$lib/runtime/ports';
import type {
  CommandError,
  InteractionAnswer,
  InteractionRequest,
  ProfileId,
  ProjectId,
  Result,
  SessionEvent,
  SessionId,
  SessionStatus,
} from '$lib/runtime/types';

/** Timeline entries kept per chat in the view (the store keeps all of them). */
export const TIMELINE_LIMIT = 5000;

export interface CardEntry {
  request: InteractionRequest;
  status: CardStatus;
  /** The option the user picked, for the read-only "Answered" line. */
  answeredWith: string | null;
  error: CommandError | null;
}

export type SessionAction = 'start' | 'resume' | 'interrupt' | 'stop' | 'force';

export class LiveSession {
  readonly id: SessionId;
  terminal = $state.raw<TerminalSource | null>(null);
  /** The live status from the runtime; null until it reports one. */
  status = $state.raw<SessionStatus | null>(null);
  title = $state<string | null>(null);
  /** A CLI process belongs to this chat in this run (started, resumed or re-attached). */
  running = $state(false);
  exitCode = $state<number | null>(null);
  /** Why the last start or resume was refused. */
  refusal = $state.raw<CommandError | null>(null);
  /** Runtime warning codes of this run (bridgeSilent, inputNotConfirmed, ...). */
  warnings = $state.raw<string[]>([]);
  timeline = $state.raw<SessionEvent[]>([]);
  cards = $state.raw<CardEntry[]>([]);
  draft = $state('');
  outcome = $state.raw<ComposerOutcome | null>(null);
  sendError = $state.raw<CommandError | null>(null);
  sending = $state(false);
  pending = $state<SessionAction | null>(null);
  /** A graceful stop left the CLI running (a dialog, background work): offer End process. */
  stillRunning = $state(false);
  lastSeq = 0;

  constructor(id: SessionId) {
    this.id = id;
  }

  get openCards(): CardEntry[] {
    return this.cards.filter((c) => c.status === 'open' || c.status === 'sending');
  }
}

export interface SessionHooks {
  /** The chat list changed (a session was created): reload it. */
  reloadSessions(): Promise<void>;
  /** Live facts for the sidebar row between reloads. */
  patchSession(
    id: SessionId,
    patch: { status?: SessionStatus; title?: string; openInteractions?: number },
  ): void;
}

type Payload = Record<string, Value>;
const payloadOf = (event: SessionEvent): Payload =>
  event.payload !== null && typeof event.payload === 'object' && !Array.isArray(event.payload)
    ? (event.payload as Payload)
    : {};
const str = (v: Value | undefined): string | null => (typeof v === 'string' ? v : null);

function isStatus(value: Value | undefined): value is SessionStatus {
  return (
    value !== null && typeof value === 'object' && !Array.isArray(value) && typeof value.state === 'string'
  );
}

function isRequest(value: Value | undefined): value is InteractionRequest & Value {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof value.id === 'string' &&
    typeof value.sessionId === 'string' &&
    Array.isArray(value.options)
  );
}

export class SessionsStore {
  readonly live = new SvelteMap<SessionId, LiveSession>();
  /** A home-composer start in flight. */
  starting = $state(false);
  /** Why the last home-composer start was refused (shown above the composer). */
  startError = $state.raw<CommandError | null>(null);
  /** The card the Inbox asked to show (scrolled into view and focused once). */
  focusRequest = $state<string | null>(null);

  readonly #rt: () => Runtime;
  readonly #hooks: SessionHooks;

  constructor(rt: () => Runtime, hooks: SessionHooks) {
    this.#rt = rt;
    this.#hooks = hooks;
  }

  get available(): boolean {
    return this.#rt().available;
  }

  get(id: SessionId): LiveSession | undefined {
    return this.live.get(id);
  }

  #ensure(id: SessionId): LiveSession {
    let session = this.live.get(id);
    if (!session) {
      session = new LiveSession(id);
      this.live.set(id, session);
    }
    return session;
  }

  /** Every card that waits for the user, oldest first (the Inbox). */
  get inbox(): CardEntry[] {
    const out: CardEntry[] = [];
    for (const session of this.live.values()) out.push(...session.openCards);
    return out;
  }

  /**
   * The home composer's Send (docs/design/ui-sessions.md 3): starts the chat. The runtime
   * takes no first prompt, so the text becomes the chat's draft; the user sends it with
   * Enter once Claude Code is ready. Returns the new chat's id.
   */
  async start(
    projectId: ProjectId,
    profileId: ProfileId,
    draft: string,
    size: TerminalSize,
  ): Promise<SessionId | null> {
    if (this.starting) return null;
    this.starting = true;
    this.startError = null;
    try {
      const result = await call(() =>
        this.#rt().sessions.start(projectId, profileId, size, (batch) => this.#onEvents(batch)),
      );
      if (result.status === 'error') {
        this.startError = result.error;
        return null;
      }
      const session = this.#attachStarted(result.data);
      session.draft = draft.trim();
      await this.#hooks.reloadSessions();
      return session.id;
    } finally {
      this.starting = false;
    }
  }

  dismissStartError(): void {
    this.startError = null;
  }

  /** Resume ([Resume], [Restart]): `claude --resume` of the chat's latest conversation. */
  async resume(id: SessionId, size: TerminalSize): Promise<boolean> {
    const session = this.#ensure(id);
    if (session.pending || session.running) return false;
    session.pending = 'resume';
    session.refusal = null;
    try {
      const result = await call(() => this.#rt().sessions.resume(id, size, (batch) => this.#onEvents(batch)));
      if (result.status === 'error') {
        session.refusal = result.error;
        return false;
      }
      this.#attachStarted(result.data);
      return true;
    } finally {
      session.pending = null;
    }
  }

  /** After a UI reload: re-attach every running chat's terminal and timeline. */
  async restore(): Promise<void> {
    const rt = this.#rt();
    if (!rt.available) return;
    const terminals = await call(() => rt.sessions.terminals());
    if (terminals.status === 'ok') {
      for (const info of terminals.data) {
        if (info.kind.type !== 'session') continue;
        const id = info.kind.sessionId;
        const session = this.#ensure(id);
        if (session.terminal) continue;
        const attached = await call(() => rt.sessions.attachTerminal(info.terminalId));
        if (attached.status === 'ok') {
          session.terminal = attached.data;
          session.running = !info.ended;
        }
        const events = await call(() =>
          rt.sessions.attachEvents(id, session.lastSeq, (batch) => this.#onEvents(batch)),
        );
        if (events.status === 'ok') session.running = events.data;
        // The replay rebuilt every card of the chat's history; only open ones belong in view.
        this.dismissClosedCards(id);
      }
    }
    await this.refreshCards(null);
  }

  /** Picks up open cards (e.g. opened before this view attached). */
  async refreshCards(sessionId: SessionId | null): Promise<void> {
    const result = await call(() => this.#rt().interactions.open(sessionId));
    if (result.status !== 'ok') return;
    for (const request of result.data) this.#openCard(request);
  }

  #attachStarted(started: StartedSession): LiveSession {
    const session = this.#ensure(started.sessionId);
    if (session.terminal && session.terminal !== started.terminal) releaseView(session.terminal);
    session.terminal = started.terminal;
    session.running = true;
    session.exitCode = null;
    session.refusal = null;
    session.stillRunning = false;
    session.warnings = [];
    if (!session.status || session.status.state === 'exited' || session.status.state === 'failed')
      session.status = { state: 'starting' };
    this.#hooks.patchSession(session.id, { status: session.status });
    return session;
  }

  // -------------------------------------------------------------------------------------
  // Composer, interrupt, stop

  /** Enter in the composer (or [Send now]): the draft goes through the input gate. */
  async send(id: SessionId): Promise<ComposerOutcome | null> {
    const session = this.live.get(id);
    if (!session || session.sending) return null;
    const text = session.draft;
    if (text.trim() === '') return null;
    session.sending = true;
    session.sendError = null;
    try {
      const result = await call(() => this.#rt().sessions.sendText(id, text));
      if (result.status === 'error') {
        session.sendError = result.error;
        session.outcome = null;
        return null;
      }
      const outcome = composerOutcome(result.data);
      session.outcome = outcome;
      // Typing since the send keeps the newer text.
      if (outcome.clearDraft && session.draft === text) session.draft = '';
      return outcome;
    } finally {
      session.sending = false;
    }
  }

  /** The user edits the draft: the last outcome line goes away. */
  editDraft(id: SessionId, text: string): void {
    const session = this.live.get(id) ?? this.#ensure(id);
    session.draft = text;
    if (session.outcome?.kind === 'sent' || session.outcome?.kind === 'queuedByCli') session.outcome = null;
    session.sendError = null;
  }

  /** [Interrupt] or Esc: one Esc, while a turn runs. */
  async interrupt(id: SessionId): Promise<Result<null> | null> {
    return this.#action(id, 'interrupt', () => this.#rt().sessions.interrupt(id));
  }

  /** Stop (confirmed), or End process (`force`, the second explicit click). */
  async stop(id: SessionId, force: boolean): Promise<Result<{ exited: boolean }> | null> {
    const result = await this.#action(id, force ? 'force' : 'stop', () =>
      this.#rt().sessions.stop(id, force),
    );
    const session = this.live.get(id);
    if (session && result?.status === 'ok') session.stillRunning = !result.data.exited;
    return result;
  }

  async #action<T>(
    id: SessionId,
    action: SessionAction,
    run: () => Promise<Result<T>>,
  ): Promise<Result<T> | null> {
    const session = this.live.get(id);
    if (!session || session.pending) return null;
    session.pending = action;
    try {
      const result = await call(run);
      if (result.status === 'error') session.sendError = result.error;
      return result;
    } finally {
      session.pending = null;
    }
  }

  // -------------------------------------------------------------------------------------
  // Cards

  card(requestId: string): CardEntry | undefined {
    for (const session of this.live.values()) {
      const entry = session.cards.find((c) => c.request.id === requestId);
      if (entry) return entry;
    }
    return undefined;
  }

  /** The user's click on a full card; `HAND_BACK` = "Answer in terminal". */
  async answer(requestId: string, answer: InteractionAnswer): Promise<boolean> {
    const entry = this.card(requestId);
    if (!entry || entry.status !== 'open') return false;
    const sessionId = entry.request.sessionId;
    this.#setCard(sessionId, requestId, { status: 'sending', error: null });
    const result = await call(() => this.#rt().interactions.answer(requestId, answer));
    if (result.status === 'error') {
      // A closed request is read-only now; anything else can be tried again by the user.
      const closed = result.error.code === 'notOpen';
      this.#setCard(sessionId, requestId, {
        status: closed ? 'expired' : 'open',
        error: closed ? null : result.error,
      });
      return false;
    }
    const handedBack = answer.optionId === null;
    this.#setCard(sessionId, requestId, {
      status: handedBack ? 'handedBack' : 'answered',
      answeredWith: answer.optionId,
    });
    return true;
  }

  /** The Inbox opened a card: the chat view scrolls to it. */
  requestFocus(requestId: string): void {
    this.focusRequest = requestId;
  }

  #openCard(request: InteractionRequest): void {
    const session = this.#ensure(request.sessionId);
    if (session.cards.some((c) => c.request.id === request.id)) return;
    session.cards = [...session.cards, { request, status: 'open', answeredWith: null, error: null }];
    this.#syncCount(session);
  }

  #setCard(sessionId: SessionId, requestId: string, patch: Partial<CardEntry>): void {
    const session = this.live.get(sessionId);
    if (!session) return;
    session.cards = session.cards.map((c) => (c.request.id === requestId ? { ...c, ...patch } : c));
    this.#syncCount(session);
  }

  #closeOpenCards(session: LiveSession, status: CardStatus): void {
    if (!session.cards.some((c) => c.status === 'open' || c.status === 'sending')) return;
    session.cards = session.cards.map((c) =>
      c.status === 'open' || c.status === 'sending' ? { ...c, status } : c,
    );
    this.#syncCount(session);
  }

  #syncCount(session: LiveSession): void {
    this.#hooks.patchSession(session.id, { openInteractions: session.openCards.length });
  }

  /** Read-only cards of a chat are cleared from its stack by the user. */
  dismissClosedCards(id: SessionId): void {
    const session = this.live.get(id);
    if (!session) return;
    session.cards = session.cards.filter((c) => c.status === 'open' || c.status === 'sending');
  }

  // -------------------------------------------------------------------------------------
  // Events

  #onEvents(batch: SessionEvent[]): void {
    // Timeline entries are appended once per batch and chat, not once per event.
    // A local grouping, not state: nothing reads it reactively.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const added = new Map<LiveSession, SessionEvent[]>();
    for (const event of batch) {
      const session = this.#ensure(event.sessionId);
      if (!this.#onEvent(session, event)) continue;
      const list = added.get(session) ?? [];
      list.push(event);
      added.set(session, list);
    }
    for (const [session, events] of added) {
      const timeline = [...session.timeline, ...events];
      session.timeline = timeline.length > TIMELINE_LIMIT ? timeline.slice(-TIMELINE_LIMIT) : timeline;
    }
  }

  /** Applies one event; returns whether it belongs on the timeline. */
  #onEvent(session: LiveSession, event: SessionEvent): boolean {
    if (event.seq > 0) {
      if (event.seq <= session.lastSeq) return false; // replayed twice (re-attach): dedupe by seq
      session.lastSeq = event.seq;
    }
    const p = payloadOf(event);
    switch (event.kind.type) {
      case 'statusChanged':
        if (isStatus(p.status)) {
          session.status = p.status;
          this.#hooks.patchSession(session.id, { status: p.status });
        }
        break;
      case 'processStarted':
        session.running = true;
        session.exitCode = null;
        break;
      case 'processExited': {
        session.running = false;
        session.stillRunning = false;
        session.exitCode = typeof p.exitCode === 'number' ? p.exitCode : null;
        this.#closeOpenCards(session, 'sessionEnded');
        const status: SessionStatus =
          p.stopRequested === true || session.exitCode === 0 || session.exitCode === null
            ? { state: 'exited' }
            : { state: 'failed' };
        session.status = status;
        this.#hooks.patchSession(session.id, { status });
        break;
      }
      case 'interactionOpened':
        if (isRequest(p.request)) this.#openCard(p.request as InteractionRequest);
        break;
      case 'interactionAnswered': {
        const requestId = str(p.requestId);
        if (requestId) {
          const handedBack = p.handedBack === true;
          this.#setCard(session.id, requestId, {
            status: handedBack ? 'handedBack' : 'answered',
            answeredWith: str(p.optionId),
          });
        }
        break;
      }
      case 'interactionClosed': {
        const requestId = str(p.requestId);
        const entry = requestId ? session.cards.find((c) => c.request.id === requestId) : undefined;
        if (requestId && entry && (entry.status === 'open' || entry.status === 'sending')) {
          const reason = str(p.reason);
          const status: CardStatus =
            reason === 'expired'
              ? 'expired'
              : reason === 'sessionEnded'
                ? 'sessionEnded'
                : 'answeredInTerminal';
          this.#setCard(session.id, requestId, { status });
        }
        break;
      }
      case 'warning': {
        const code = str(p.code);
        if (code && !session.warnings.includes(code)) session.warnings = [...session.warnings, code];
        break;
      }
      case 'other':
        if (event.kind.value === 'terminalTitle') {
          const title = str(p.title)?.trim();
          if (title) {
            session.title = title;
            this.#hooks.patchSession(session.id, { title });
          }
        }
        break;
      default:
        break;
    }
    return event.kind.type !== 'other' || event.kind.value !== 'terminalTitle';
  }

  /** Forgets a chat's live state (its terminal view is disposed). */
  forget(id: SessionId): void {
    const session = this.live.get(id);
    if (!session) return;
    if (session.terminal) releaseView(session.terminal);
    this.live.delete(id);
  }
}
