// Chats on the structured transport (docs/design/chat-structured.md 3-5): their live
// state, the conversation built from their events, the interaction cards, the composer
// draft and the trust gate. Every call that reaches a CLI process is a method the UI calls
// from a user action (Enter, a click): nothing here sends, retries, resumes or answers on
// its own (hard constraint 4). Events only update what the UI shows (constraint 11).

import { SvelteMap } from 'svelte/reactivity';
import type { CardStatus } from '$lib/cards/model';
import {
  chatEvent,
  kindName,
  storedStatus,
  type ChatEvent,
  type ChatState,
  type McpServer,
  type SlashCommand,
} from '$lib/chat/events';
import { ChatTimeline, type Schedule, type UserItem } from '$lib/chat/timeline.svelte';
import type { DraftAttachment } from '$lib/chat/composer';
import type { Value } from '$lib/ipc/client';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import {
  DEFAULT_OPTIONS,
  EFFORTS,
  PERMISSION_MODES,
  type ChatOptions,
  type CommandError,
  type EffectiveSettings,
  type Effort,
  type EffortSettings,
  type InteractionAnswer,
  type InteractionRequest,
  type ModelInfo,
  type OutgoingMessage,
  type PermissionMode,
  type ProfileId,
  type ProjectId,
  type Result,
  type SessionEvent,
  type SessionId,
  type SessionStatus,
  type TrustStatus,
} from '$lib/runtime/types';
import { needsTrust } from '$lib/sessions/state';

export interface CardEntry {
  request: InteractionRequest;
  status: CardStatus;
  /** The option the user picked, for the read-only "Answered" line. */
  answeredWith: string | null;
  /** Where the user chose to save an "always" rule (the option's own scope or another). */
  answeredScope?: string | null;
  error: CommandError | null;
}

export type SessionAction = 'interrupt' | 'stop' | 'retry' | 'model' | 'mode' | 'effort' | 'rename';

/** What the init event told about the running CLI. */
export interface InitInfo {
  model: string | null;
  permissionMode: string | null;
  cwd: string | null;
  /** The `/` menu: from the init event, then the richer `commandsChanged` list. */
  commands: SlashCommand[];
  tools: string[];
  mcpServers: McpServer[];
  /** The effort the CLI runs with (chosen when the chat started). */
  effort: Effort | null;
}

const emptyInit = (): InitInfo => ({
  model: null,
  permissionMode: null,
  cwd: null,
  commands: [],
  tools: [],
  mcpServers: [],
  effort: null,
});

export class LiveSession {
  readonly id: SessionId;
  readonly timeline: ChatTimeline;
  /** The live state from the runtime; null until it reports one. */
  state = $state<ChatState | null>(null);
  stateReason = $state<string | null>(null);
  title = $state<string | null>(null);
  /** A CLI process belongs to this chat in this run. */
  running = $state(false);
  exitCode = $state<number | null>(null);
  init = $state.raw<InitInfo | null>(null);
  /** What the chips chose: the next start or resume uses it; model and mode apply live. */
  options = $state.raw<ChatOptions>(DEFAULT_OPTIONS);
  /** Why the last send or retry was refused. */
  refusal = $state.raw<CommandError | null>(null);
  /** Runtime warning codes of this run. */
  warnings = $state.raw<string[]>([]);
  cards = $state.raw<CardEntry[]>([]);
  draft = $state('');
  attachments = $state.raw<DraftAttachment[]>([]);
  sending = $state(false);
  /** A control request failed (interrupt, model, mode, rename). */
  actionError = $state.raw<CommandError | null>(null);
  pending = $state<SessionAction | null>(null);
  /** The CLI retries an API call (attempt, of how many): shown on the Working row. */
  retrying = $state.raw<{ attempt: number | null; maxRetries: number | null } | null>(null);
  /** The model catalog this chat's CLI reported (`modelsChanged`); empty until it did. */
  models = $state.raw<ModelInfo[]>([]);
  /** The effort the CLI reports it applies (`get_settings`), when it said. */
  effective = $state.raw<EffectiveSettings | null>(null);
  /** The events channel of this run is attached (one per chat, so deltas arrive once). */
  attached = false;
  /** Stored events replay (until `replayDone`): they rebuild the view, they are not news. */
  replaying = false;
  lastSeq = 0;

  constructor(id: SessionId, schedule?: Schedule) {
    this.id = id;
    this.timeline = new ChatTimeline(schedule);
  }

  get openCards(): CardEntry[] {
    return this.cards.filter((c) => c.status === 'open' || c.status === 'sending');
  }

  /** A turn runs (Send becomes Stop, Esc interrupts). */
  get working(): boolean {
    return this.running && (this.state === 'working' || this.state === 'needsYou');
  }
}

/** The trust gate in front of a start, send or retry (chat-structured.md 1). */
export interface TrustPrompt {
  projectId: ProjectId;
  status: TrustStatus | null;
  error: CommandError | null;
  busy: boolean;
  /** What the user was doing; it continues after "Trust this folder" (the same click). */
  then: 'start' | 'send' | 'retry';
}

export interface SessionHooks {
  /** The chat list changed (a session was created): reload it. */
  reloadSessions(): Promise<void>;
  /**
   * Live facts for the sidebar row between reloads; `ts` is the time of the event behind
   * them (the row's last activity, never moved back).
   */
  patchSession(
    id: SessionId,
    patch: { status?: SessionStatus; title?: string; openInteractions?: number; ts?: number },
  ): void;
  /** The project of a chat (for the trust gate of a send or retry). */
  projectOf(id: SessionId): ProjectId | null;
  /** The account of a chat (its model catalog is the account's). */
  profileOf?(id: SessionId): ProfileId | null;
  /** The chat's stored title ('' when it has none yet). */
  titleOf?(id: SessionId): string;
}

export interface StartRequest {
  projectId: ProjectId;
  profileId: ProfileId;
  options: ChatOptions;
  text: string;
  attachments: DraftAttachment[];
  /** The chat exists and its first message went out (the view opens it). */
  onStarted?: (id: SessionId) => void;
}

const outgoing = (text: string, attachments: readonly DraftAttachment[]): OutgoingMessage => ({
  text,
  attachments: attachments.map((a) => ({ name: a.name, mediaType: a.mediaType, dataBase64: a.dataBase64 })),
});

export class SessionsStore {
  readonly live = new SvelteMap<SessionId, LiveSession>();
  /** A home-composer start in flight. */
  starting = $state(false);
  /** Why the last home-composer start was refused (shown above the composer). */
  startError = $state.raw<CommandError | null>(null);
  /** The card the Inbox asked to show (scrolled into view and focused once). */
  focusRequest = $state<string | null>(null);
  trust = $state.raw<TrustPrompt | null>(null);
  /** Each account's model catalog as its CLI last reported it (the home composer's list). */
  readonly profileModels = new SvelteMap<ProfileId, ModelInfo[]>();

  readonly #rt: () => Runtime;
  readonly #hooks: SessionHooks;
  readonly #schedule: Schedule | undefined;
  /** What continues after the trust gate: one action, run only on the user's click. */
  #afterTrust: (() => Promise<unknown>) | null = null;

  constructor(rt: () => Runtime, hooks: SessionHooks, schedule?: Schedule) {
    this.#rt = rt;
    this.#hooks = hooks;
    this.#schedule = schedule;
  }

  get available(): boolean {
    return this.#rt().available;
  }

  get(id: SessionId): LiveSession | undefined {
    return this.live.get(id);
  }

  /** Reads an account's model catalog (`profile_models`); a read, nothing reaches the CLI. */
  async loadProfileModels(profileId: ProfileId): Promise<void> {
    if (!this.available) return;
    const result = await call(() => this.#rt().profiles.models(profileId));
    if (result.status === 'ok' && (result.data.length > 0 || !this.profileModels.has(profileId)))
      this.profileModels.set(profileId, result.data);
  }

  /** The models a chat offers: its own CLI's catalog, else its account's last one. */
  catalog(session: LiveSession | undefined, profileId: ProfileId | null): ModelInfo[] {
    if (session && session.models.length > 0) return session.models;
    return (profileId ? this.profileModels.get(profileId) : undefined) ?? [];
  }

  #ensure(id: SessionId): LiveSession {
    let session = this.live.get(id);
    if (!session) {
      session = new LiveSession(id, this.#schedule);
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

  // -------------------------------------------------------------------------------------
  // Start, open, send

  /**
   * The home composer's Send: starts the chat and sends the typed text as its first
   * message, both as the result of that one click (chat-structured.md 5). Returns the new
   * chat's id, or null (refused, or waiting for the trust gate).
   */
  async start(request: StartRequest): Promise<SessionId | null> {
    if (this.starting || request.text.trim() === '') return null;
    this.starting = true;
    this.startError = null;
    try {
      const result = await call(() =>
        this.#rt().sessions.start(request.projectId, request.profileId, request.options, (batch) =>
          this.#onEvents(batch),
        ),
      );
      if (result.status === 'error') {
        if (needsTrust(result.error)) this.#askTrust(request.projectId, 'start', () => this.start(request));
        else this.startError = result.error;
        return null;
      }
      const session = this.#ensure(result.data.sessionId);
      session.attached = true;
      session.running = true;
      session.options = request.options;
      if (!session.state || session.state === 'exited') this.#setState(session, 'starting', null);
      await this.#send(session, request.text, request.attachments);
      await this.#hooks.reloadSessions();
      request.onStarted?.(session.id);
      return session.id;
    } finally {
      this.starting = false;
    }
  }

  dismissStartError(): void {
    this.startError = null;
  }

  /**
   * The chat view shows a chat: its stored events replay into the conversation, then live
   * ones follow (one channel per chat and run). Reads only; nothing reaches the CLI.
   */
  async open(id: SessionId): Promise<void> {
    const session = this.#ensure(id);
    if (session.attached || !this.available) return;
    session.attached = true;
    // A runtime that ends its replay with `replayDone` gets the replay's meaning applied
    // there (CU-04: large batches can arrive after the call resolved).
    const marker = this.#rt().replayMarker === true;
    session.replaying = marker;
    const result = await call(() =>
      this.#rt().sessions.attachEvents(id, session.lastSeq, (batch) => this.#onEvents(batch)),
    );
    if (result.status === 'error') {
      session.attached = false;
      session.replaying = false;
      return;
    }
    if (marker) return;
    session.running = result.data;
    // The replay rebuilt every card of the chat's history; the open ones come back below.
    this.#closeOpenCards(session, 'sessionEnded', true);
    await this.refreshCards(id);
  }

  /** The replay ended (`replayDone`): what it means for the chat now. */
  #replayDone(session: LiveSession, e: Extract<ChatEvent, { type: 'replayDone' }>): void {
    session.replaying = false;
    session.running = e.running;
    // The stored options are what the next start uses (CU-15).
    if (e.options) session.options = e.options;
    if (
      !e.running &&
      (session.state === 'starting' || session.state === 'working' || session.state === 'needsYou')
    )
      this.#setState(session, 'exited', null, e.ts);
    // The replay rebuilt every card of the chat's history; the open ones come back below.
    this.#closeOpenCards(session, 'sessionEnded');
    void this.refreshCards(session.id);
  }

  /** Picks up open cards (e.g. opened before this view attached). */
  async refreshCards(sessionId: SessionId | null): Promise<void> {
    const result = await call(() => this.#rt().interactions.open(sessionId));
    if (result.status !== 'ok') return;
    for (const request of result.data) this.#openCard(request);
  }

  /** Enter in the composer: the draft and its attachments go to the CLI. */
  async send(id: SessionId): Promise<boolean> {
    const session = this.live.get(id);
    if (!session || session.sending) return false;
    const text = session.draft;
    const attachments = session.attachments;
    if (text.trim() === '' && attachments.length === 0) return false;
    return this.#send(session, text, attachments);
  }

  async #send(session: LiveSession, text: string, attachments: DraftAttachment[]): Promise<boolean> {
    session.sending = true;
    session.refusal = null;
    // The message shows at once and the box clears; a refused send puts both back.
    // Sent while a turn runs, it waits after the conversation until that turn ends.
    const local: UserItem = session.timeline.addLocal(
      text,
      attachments.map((a) => ({ kind: 'image', name: a.name, mediaType: a.mediaType, url: a.url })),
      Date.now(),
      session.working,
    );
    if (session.draft === text) session.draft = '';
    session.attachments = session.attachments.filter((a) => !attachments.includes(a));
    try {
      const result = await call(() => this.#rt().sessions.send(session.id, outgoing(text, attachments)));
      if (result.status === 'error') {
        session.timeline.removeLocal(local);
        if (session.draft === '') session.draft = text;
        session.attachments = [...attachments, ...session.attachments];
        if (needsTrust(result.error)) {
          const project = this.#hooks.projectOf(session.id);
          if (project) this.#askTrust(project, 'send', () => this.send(session.id));
        } else session.refusal = result.error;
        return false;
      }
      if (result.data.held) {
        // Nothing was written (an internal error): the text goes back, with the reason.
        session.timeline.removeLocal(local);
        if (session.draft === '') session.draft = text;
        session.attachments = [...attachments, ...session.attachments];
        session.refusal = { kind: 'refused', code: result.data.reason, message: result.data.reason ?? '' };
        return false;
      }
      // A send to a chat without a process started it again (`--resume`) first.
      if (!session.running) {
        session.running = true;
        session.exitCode = null;
      }
      return true;
    } finally {
      session.sending = false;
    }
  }

  editDraft(id: SessionId, text: string): void {
    const session = this.#ensure(id);
    session.draft = text;
    session.refusal = null;
  }

  addAttachments(id: SessionId, added: DraftAttachment[]): void {
    const session = this.#ensure(id);
    session.attachments = [...session.attachments, ...added];
  }

  removeAttachment(id: SessionId, attachmentId: string): void {
    const session = this.live.get(id);
    if (session) session.attachments = session.attachments.filter((a) => a.id !== attachmentId);
  }

  dismissRefusal(id: SessionId): void {
    const session = this.live.get(id);
    if (session) session.refusal = null;
  }

  // -------------------------------------------------------------------------------------
  // Controls: each is the user's click or key

  /** [Stop] while working, or Esc: the control-protocol interrupt. */
  async interrupt(id: SessionId): Promise<boolean> {
    const session = this.live.get(id);
    if (!session?.working) return false;
    return this.#action(session, 'interrupt', () => this.#rt().sessions.interrupt(id));
  }

  /** Stop in the chat menu: the process ends; the next message resumes the chat. */
  async stop(id: SessionId): Promise<boolean> {
    const session = this.live.get(id);
    if (!session?.running) return false;
    return this.#action(session, 'stop', () => this.#rt().sessions.stop(id));
  }

  /**
   * [Retry] after an error. The runtime starts a chat again on its next message, so Retry
   * sends the user's last message again, on this click. A message with images cannot be
   * sent again (their data is not stored): its text goes back to the composer instead.
   */
  async retry(id: SessionId): Promise<boolean> {
    const session = this.#ensure(id);
    if (session.pending || session.sending) return false;
    const last = session.timeline.lastUserMessage();
    if (!last) return false;
    if (last.attachments.length > 0 || last.text.trim() === '') {
      if (session.draft.trim() === '') session.draft = last.text;
      return false;
    }
    session.pending = 'retry';
    try {
      return await this.#send(session, last.text, []);
    } finally {
      session.pending = null;
    }
  }

  /**
   * The model chip: the runtime applies it now while the process runs, else at the next
   * start (it keeps the chat's options).
   */
  async setModel(id: SessionId, model: string | null): Promise<void> {
    const session = this.#ensure(id);
    const before = session.options;
    session.options = { ...session.options, model };
    const ok = await this.#action(session, 'model', () => this.#rt().sessions.setModel(id, model));
    if (!ok && session.options.model === model) session.options = before;
  }

  /** The mode chip. A mode the running CLI refuses (`auto` on its model) is not kept. */
  async setPermissionMode(id: SessionId, mode: PermissionMode): Promise<void> {
    const session = this.#ensure(id);
    const before = session.options;
    session.options = { ...session.options, permissionMode: mode };
    const ok = await this.#action(session, 'mode', () => this.#rt().sessions.setPermissionMode(id, mode));
    if (!ok && session.options.permissionMode === mode) session.options = before;
  }

  /**
   * The effort chip and the Ultracode switch: both go together (the CLI turns Ultracode off
   * on an effort change that leaves it out). Now while the process runs, else at the next
   * start; a change the CLI refuses is not kept.
   */
  async applySettings(id: SessionId, settings: EffortSettings): Promise<void> {
    const session = this.#ensure(id);
    const before = session.options;
    session.options = { ...session.options, effort: settings.effort, ultracode: settings.ultracode };
    let effective: EffectiveSettings | null = null;
    const ok = await this.#action(session, 'effort', async () => {
      const result = await this.#rt().sessions.applySettings(id, settings);
      if (result.status === 'ok') effective = result.data.effective;
      return result;
    });
    if (!ok) {
      if (session.options.effort === settings.effort && session.options.ultracode === settings.ultracode)
        session.options = before;
      return;
    }
    if (effective) session.effective = effective;
  }

  async rename(id: SessionId, title: string): Promise<boolean> {
    const next = title.trim();
    if (next === '') return false;
    const session = this.#ensure(id);
    const ok = await this.#action(session, 'rename', () => this.#rt().sessions.rename(id, next));
    if (ok) {
      session.title = next;
      this.#hooks.patchSession(id, { title: next });
    }
    return ok;
  }

  async #action(
    session: LiveSession,
    action: SessionAction,
    run: () => Promise<Result<unknown>>,
  ): Promise<boolean> {
    if (session.pending) return false;
    session.pending = action;
    session.actionError = null;
    try {
      const result = await call(run);
      if (result.status === 'error') session.actionError = result.error;
      return result.status === 'ok';
    } finally {
      session.pending = null;
    }
  }

  dismissActionError(id: SessionId): void {
    const session = this.live.get(id);
    if (session) session.actionError = null;
  }

  // -------------------------------------------------------------------------------------
  // The trust gate

  #askTrust(projectId: ProjectId, then: TrustPrompt['then'], resume: () => Promise<unknown>): void {
    this.#afterTrust = resume;
    this.trust = { projectId, status: null, error: null, busy: true, then };
    void call(() => this.#rt().trust.status(projectId)).then((result) => {
      if (this.trust?.projectId !== projectId) return;
      this.trust =
        result.status === 'ok'
          ? { ...this.trust, status: result.data, busy: false }
          : { ...this.trust, error: result.error, busy: false };
    });
  }

  /**
   * "Trust this folder": records the trust for exactly the fingerprint the user saw, then
   * continues what they were doing (the start, the send), as part of this click.
   */
  async acceptTrust(): Promise<boolean> {
    const prompt = this.trust;
    if (!prompt?.status || prompt.busy) return false;
    this.trust = { ...prompt, busy: true, error: null };
    const result = await call(() =>
      this.#rt().trust.accept(prompt.projectId, prompt.status?.fingerprint ?? ''),
    );
    if (result.status === 'error') {
      // The folder changed while the dialog was open: show what it runs now, ask again.
      const fresh =
        result.error.code === 'trustChanged'
          ? await call(() => this.#rt().trust.status(prompt.projectId))
          : null;
      this.trust = {
        ...prompt,
        status: fresh?.status === 'ok' ? fresh.data : prompt.status,
        busy: false,
        error: result.error,
      };
      return false;
    }
    const resume = this.#afterTrust;
    this.#afterTrust = null;
    this.trust = null;
    await resume?.();
    return true;
  }

  /** Cancel: nothing starts; the draft stays where it was. */
  cancelTrust(): void {
    this.#afterTrust = null;
    this.trust = null;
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

  /** The user's click on a full card (brief 8.4). */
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
    const scope = entry.request.options.find((o) => o.id === answer.optionId)?.scope ?? null;
    this.#setCard(sessionId, requestId, {
      status: 'answered',
      answeredWith: answer.optionId,
      answeredScope: answer.destination ?? scope,
    });
    return true;
  }

  /** The Inbox opened a card: the chat view scrolls to it. */
  requestFocus(requestId: string): void {
    this.focusRequest = requestId;
  }

  #openCard(request: InteractionRequest): void {
    const session = this.#ensure(request.sessionId);
    const known = session.cards.find((c) => c.request.id === request.id);
    if (known) {
      // Re-attached: the replay closed it, the runtime says it is still open.
      if (known.status === 'sessionEnded') this.#setCard(session.id, request.id, { status: 'open', request });
    } else {
      session.cards = [...session.cards, { request, status: 'open', answeredWith: null, error: null }];
      this.#syncCount(session);
    }
    // Its place in the conversation comes from the replay; one the replay lacks goes last.
    if (session.attached && !session.timeline.get(`card:${request.id}`))
      session.timeline.apply([
        { type: 'cardOpened', request, seq: 0, ts: Date.now(), itemId: null } satisfies ChatEvent,
      ]);
  }

  #setCard(sessionId: SessionId, requestId: string, patch: Partial<CardEntry>): void {
    const session = this.live.get(sessionId);
    if (!session) return;
    session.cards = session.cards.map((c) => (c.request.id === requestId ? { ...c, ...patch } : c));
    this.#syncCount(session);
  }

  #closeOpenCards(session: LiveSession, status: CardStatus, quiet = false): void {
    if (!session.cards.some((c) => c.status === 'open' || c.status === 'sending')) return;
    session.cards = session.cards.map((c) =>
      c.status === 'open' || c.status === 'sending' ? { ...c, status } : c,
    );
    if (!quiet) this.#syncCount(session);
  }

  #syncCount(session: LiveSession): void {
    // A replay rebuilds old cards; the count follows once it ended.
    if (session.replaying) return;
    this.#hooks.patchSession(session.id, { openInteractions: session.openCards.length });
  }

  // -------------------------------------------------------------------------------------
  // Events

  /**
   * The chat's state. The sidebar row follows live states only (a replay must not move or
   * re-colour it, CU-07), with the event's own time as its last activity.
   */
  #setState(session: LiveSession, state: ChatState, reason: string | null, ts?: number): void {
    session.state = state;
    session.stateReason = reason;
    if (!session.replaying) this.#hooks.patchSession(session.id, { status: storedStatus(state), ts });
  }

  #onEvents(batch: SessionEvent[]): void {
    // A local grouping per batch, not state: nothing reads it reactively.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const chat = new Map<LiveSession, ChatEvent[]>();
    for (const raw of batch) {
      const session = this.#ensure(raw.sessionId);
      if (raw.seq > 0) {
        if (raw.seq <= session.lastSeq) continue; // replayed twice: dedupe by seq
        session.lastSeq = raw.seq;
      }
      this.#title(session, raw);
      const event = chatEvent(raw);
      if (!event) continue;
      if (event.type === 'userPrompt') this.#untitled(session, event.text);
      this.#onEvent(session, event);
      const list = chat.get(session) ?? [];
      list.push(event);
      chat.set(session, list);
    }
    for (const [session, events] of chat) session.timeline.apply(events);
  }

  #title(session: LiveSession, raw: SessionEvent): void {
    const name = kindName(raw);
    if (name !== 'terminalTitle' && name !== 'titleChanged' && name !== 'chatRenamed') return;
    const p = raw.payload as Record<string, Value> | null;
    const title = typeof p?.title === 'string' ? p.title.trim() : '';
    if (!title) return;
    session.title = title;
    this.#hooks.patchSession(session.id, { title });
  }

  /**
   * A chat without a title takes the first line of its first prompt (chat-structured.md
   * 4, as the runtime stores it), shown at once instead of after the next list reload.
   */
  #untitled(session: LiveSession, text: string): void {
    if (session.title || (this.#hooks.titleOf?.(session.id) ?? 'x') !== '') return;
    const line =
      text
        .split(/\r?\n/u)
        .find((l) => l.trim() !== '')
        ?.trim() ?? '';
    if (!line) return;
    const title = [...line].slice(0, 80).join('');
    session.title = title;
    this.#hooks.patchSession(session.id, { title });
  }

  /** Session-level facts of one event; the conversation itself is the timeline's. */
  #onEvent(session: LiveSession, event: ChatEvent): void {
    switch (event.type) {
      case 'replayDone':
        this.#replayDone(session, event);
        break;
      case 'models': {
        if (event.models.length === 0) break;
        session.models = event.models;
        const profile = this.#hooks.profileOf?.(session.id);
        if (profile) this.profileModels.set(profile, event.models);
        break;
      }
      case 'settingsReported':
        session.effective = event.effective;
        break;
      case 'effortChanged':
        session.options = { ...session.options, effort: event.effort, ultracode: event.ultracode };
        if (event.effective) session.effective = event.effective;
        break;
      case 'init':
        session.init = {
          model: event.model,
          permissionMode: event.permissionMode,
          cwd: event.cwd,
          // A richer list from `commandsChanged` stays; else the init event's names.
          commands:
            session.init?.commands.some((c) => c.description) === true
              ? session.init.commands
              : event.slashCommands.map((name) => ({ name, description: null, argumentHint: null })),
          tools: event.tools,
          mcpServers: event.mcpServers,
          effort: EFFORTS.includes(event.effort as Effort) ? (event.effort as Effort) : null,
        };
        // A replayed init says the process ran then, not that it runs now (CU-04).
        if (!session.replaying) session.running = true;
        if (session.state === 'starting' || session.state === null)
          this.#setState(session, 'idle', null, event.ts);
        break;
      case 'status': {
        // An unexpected exit's excerpt (processExited.error) says more than its code.
        const keep = event.reason === 'processExited' && session.state === 'error' && session.stateReason;
        this.#setState(session, event.state, keep ? session.stateReason : event.reason, event.ts);
        if (event.state === 'exited') session.running = false;
        if (event.state !== 'working') session.retrying = null;
        break;
      }
      case 'commands':
        session.init = { ...(session.init ?? emptyInit()), commands: event.commands };
        break;
      case 'modelChanged':
        session.init = { ...(session.init ?? emptyInit()), model: event.model };
        break;
      case 'modeChanged':
        session.init = { ...(session.init ?? emptyInit()), permissionMode: event.permissionMode };
        // The CLI changed the mode (e.g. "Approve and accept edits"): it is the chat's now.
        if (PERMISSION_MODES.includes(event.permissionMode as PermissionMode))
          session.options = { ...session.options, permissionMode: event.permissionMode as PermissionMode };
        break;
      case 'apiRetry':
        session.retrying = { attempt: event.attempt, maxRetries: event.maxRetries };
        break;
      case 'text':
      case 'textDelta':
        session.retrying = null;
        break;
      case 'processStarted':
        if (!session.replaying) session.running = true;
        session.exitCode = null;
        break;
      case 'processExited': {
        session.running = false;
        session.exitCode = event.exitCode;
        this.#closeOpenCards(session, 'sessionEnded');
        const failed =
          !event.stopRequested && !event.idleExit && event.exitCode !== null && event.exitCode !== 0;
        // An error status that came first (a refused start) is not replaced (BT-12).
        if (!failed && session.state === 'error' && event.stopRequested) break;
        this.#setState(
          session,
          failed ? 'error' : 'exited',
          failed ? (event.error ?? `exit ${event.exitCode}`) : event.idleExit ? 'idle' : null,
          event.ts,
        );
        break;
      }
      case 'cardOpened': {
        const known = session.cards.some((c) => c.request.id === event.request.id);
        if (!known) {
          session.cards = [
            ...session.cards,
            { request: event.request, status: 'open', answeredWith: null, error: null },
          ];
          this.#syncCount(session);
        }
        break;
      }
      case 'cardAnswered':
        this.#setCard(session.id, event.requestId, { status: 'answered', answeredWith: event.optionId });
        break;
      case 'cardClosed': {
        const entry = session.cards.find((c) => c.request.id === event.requestId);
        if (entry && (entry.status === 'open' || entry.status === 'sending')) {
          const status: CardStatus =
            event.reason === 'expired'
              ? 'expired'
              : event.reason === 'sessionEnded'
                ? 'sessionEnded'
                : 'closed';
          this.#setCard(session.id, event.requestId, { status });
        }
        break;
      }
      case 'warning':
        if (!session.warnings.includes(event.code)) session.warnings = [...session.warnings, event.code];
        break;
      default:
        break;
    }
  }

  /** Forgets a chat's live state. */
  forget(id: SessionId): void {
    this.live.delete(id);
  }
}
