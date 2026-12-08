// Chats on the structured transport: their live
// state, the conversation built from their events, the interaction cards, the composer
// draft and the trust gate. Every call that reaches a CLI process is a method the UI calls
// from a user action (Enter, a click): nothing here sends, retries, resumes or answers on
// its own (hard constraint 4). Events only update what the UI shows (constraint 11).
//
// Sub-stores: cards, options, home, activity, extensions and bypass each live in
// their own file with their part of a chat's state (`session.parts`) and their events; this store
// keeps the lifecycle (open, send, controls, the trust gate) and the public API, which
// forwards to them. A new sub-store is a SessionPart plus one line in `#parts`.

import { SvelteMap } from 'svelte/reactivity';
import {
  chatEvent,
  isAgentWork,
  kindName,
  storedStatus,
  type ChatEvent,
  type ChatState,
  type ScheduledJob,
  type SlashCommand,
} from '$lib/chat/events';
import type { RevealTarget } from '$lib/chat/reveal';
import { ChatTimeline, type Schedule, type UserItem } from '$lib/chat/timeline.svelte';
import type { DraftAttachment } from '$lib/chat/composer';
import { topKey } from '$lib/chat/turns';
import type { LimitStop, Value } from '$lib/ipc/client';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import {
  EFFORTS,
  type ChatOptions,
  type CommandError,
  type EffectiveSettings,
  type Effort,
  type EffortSettings,
  type IdleChat,
  type InteractionAnswer,
  type ModelInfo,
  type OutgoingMessage,
  type ChatMode,
  type ProfileId,
  type ProjectId,
  type Result,
  type SessionEvent,
  type SessionId,
  type SessionStatus,
  type TrustStatus,
  type WorktreeId,
} from '$lib/runtime/types';
import { needsTrust } from '$lib/sessions/state';
import { ActivityStore, SessionActivity, type StopResult } from './activity.svelte';
import { AlertsStore, SessionAlerts } from './alerts.svelte';
import { BranchStore, type BranchRequest } from './branch.svelte';
import { BypassStore, SessionBypass } from './bypass.svelte';
import { CardsStore, SessionCards, type CardEntry } from './cards.svelte';
import { ContextStore, SessionContext } from './context.svelte';
import { ExtensionsStore, SessionExtensions } from './extensions.svelte';
import { HomeStore, titleFrom, type StartRequest } from './home.svelte';
import { OptionsStore, SessionOptions } from './options.svelte';
import { UsageStore } from './usage.svelte';
import { SessionView } from './view.svelte';
import type { InitInfo, SessionAction, SessionPart, SessionsContext } from './sessionParts';

export type { BranchRequest } from './branch.svelte';
export type { CardEntry } from './cards.svelte';
export type { StartRequest } from './home.svelte';
export type { InitInfo, SessionAction } from './sessionParts';

export class LiveSession {
  readonly id: SessionId;
  readonly timeline: ChatTimeline;
  /** Each sub-store's state of this chat. */
  readonly parts = {
    cards: new SessionCards(),
    options: new SessionOptions(),
    activity: new SessionActivity(),
    extensions: new SessionExtensions(),
    context: new SessionContext(),
    alerts: new SessionAlerts(),
    bypass: new SessionBypass(),
    view: new SessionView(),
  };
  /** The live state from the runtime; null until it reports one. */
  state = $state<ChatState | null>(null);
  stateReason = $state<string | null>(null);
  title = $state<string | null>(null);
  /** A CLI process belongs to this chat in this run. */
  running = $state(false);
  exitCode = $state<number | null>(null);
  init = $state.raw<InitInfo | null>(null);
  /** Why the last send or retry was refused. */
  refusal = $state.raw<CommandError | null>(null);
  draft = $state('');
  attachments = $state.raw<DraftAttachment[]>([]);
  sending = $state(false);
  /** A control request failed (interrupt, model, mode, rename). */
  actionError = $state.raw<CommandError | null>(null);
  /** Which control failed, when it was one of the chat's own (the composer words its notice). */
  failedAction = $state<SessionAction | null>(null);
  pending = $state<SessionAction | null>(null);
  /** The events channel of this run is attached (one per chat, so deltas arrive once). */
  attached = false;
  /** Why the chat's events could not be read: the view offers to try again. */
  attachError = $state.raw<CommandError | null>(null);
  /** Stored events replay (until `replayDone`): they rebuild the view, they are not news. */
  replaying = false;
  /** Its stored events were read: what the view shows is all there is. */
  loaded = $state(false);
  /**
   * Its dock knows whether a card stands in the composer's place: no replay rebuilt its cards, the
   * runtime said after it which of them are still open, or it is late to say, and the cards stand as
   * the replay left them until it does (`CardsStore.settle`, `ANSWER_WAIT_MS`).
   */
  cardsKnown = $state(true);
  /** The highest stored `seq` seen (a re-attach asks for what came after it). */
  lastSeq = 0;
  /**
   * Every stored `seq` applied so far: a replay and the live pipeline may both deliver an
   * event, in either order, and it is applied once (a high-water mark would drop a
   * whole replay that came after one newer live event).
   */
  // A plain set, not state: nothing reads it reactively.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly seen = new Set<number>();
  /**
   * Transient frames (`seq` 0, such as streamed deltas) that came before `replayDone`:
   * applied right after it, so a streaming block lands below the history.
   */
  held: SessionEvent[] = [];

  constructor(id: SessionId, schedule?: Schedule) {
    this.id = id;
    this.timeline = new ChatTimeline(schedule);
  }

  /** What the chips chose: the next start or resume uses it; model and mode apply live. */
  get options(): ChatOptions {
    return this.parts.options.options;
  }
  set options(value: ChatOptions) {
    this.parts.options.options = value;
  }

  /** The model catalog this chat's CLI reported (`modelsChanged`); empty until it did. */
  get models(): ModelInfo[] {
    return this.parts.options.models;
  }
  set models(value: ModelInfo[]) {
    this.parts.options.models = value;
  }

  /** The effort the CLI reports it applies (`get_settings`), when it said. */
  get effective(): EffectiveSettings | null {
    return this.parts.options.effective;
  }
  set effective(value: EffectiveSettings | null) {
    this.parts.options.effective = value;
  }

  get cards(): CardEntry[] {
    return this.parts.cards.cards;
  }
  set cards(value: CardEntry[]) {
    this.parts.cards.cards = value;
  }

  get openCards(): CardEntry[] {
    return this.parts.cards.open;
  }

  /** The CLI retries an API call (attempt, of how many): shown on the running turn's line of work. */
  get retrying(): SessionActivity['retrying'] {
    return this.parts.activity.retrying;
  }
  set retrying(value: SessionActivity['retrying']) {
    this.parts.activity.retrying = value;
  }

  /** Runtime warning codes of this run. */
  get warnings(): string[] {
    return this.parts.activity.warnings;
  }
  set warnings(value: string[]) {
    this.parts.activity.warnings = value;
  }

  /** A turn runs (Send becomes Stop), or waits for the user. */
  get working(): boolean {
    return this.running && (this.state === 'working' || this.state === 'needsYou');
  }
}

/** What a chat's `/` list offers. */
export interface ChatCommands {
  items: readonly SlashCommand[];
  /** Those that need a terminal: never listed. */
  hidden: readonly string[];
  /** Init's skills: a bare name among them is the project's. */
  skills: readonly string[];
}

/** The commands the chat's CLI said it has, with those it said need a terminal, and its skills. */
export function chatCommands(session: LiveSession): ChatCommands {
  const loaded = session.parts.extensions.loaded;
  return {
    items: session.init?.commands ?? [],
    hidden: loaded?.terminalCommands ?? [],
    skills: loaded?.skills ?? [],
  };
}

/** What the chat's Stop stops now: its turn, else the agents that run without one; null: nothing. */
export function stopTarget(session: LiveSession): 'turn' | 'agents' | null {
  if (!session.running) return null;
  if (session.working) return 'turn';
  return session.parts.activity.stoppable.some((task) => isAgentWork(task.kind)) ? 'agents' : null;
}

/** The trust gate in front of a start, send or retry. */
export interface TrustPrompt {
  projectId: ProjectId;
  /** The chat a send or retry continues: its resume may load session mods. */
  sessionId: SessionId | null;
  /** A new chat in this Monolith worktree: the gate looks at the worktree's own folder. */
  worktreeId: WorktreeId | null;
  status: TrustStatus | null;
  error: CommandError | null;
  busy: boolean;
  /**
   * What the user was doing; it continues after "Trust" (the same click).
   * `worktree`: the worktree dialog's "Review folder…" (nothing starts; the dialog returns).
   * `branch`: Branch chat: the new chat starts, then its first message if typed.
   * `lsp`: a file's language server (its popover's Trust this folder): the server starts after.
   * `settings`: "Review" in Settings, Projects: nothing starts, and a trusted folder can be left.
   * `tools`: a change of Settings, Tools that runs Claude Code's command in the project.
   */
  then: 'start' | 'send' | 'retry' | 'worktree' | 'branch' | 'settings' | 'lsp' | 'tools';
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
    patch: {
      status?: SessionStatus;
      title?: string;
      openInteractions?: number;
      ts?: number;
      archived?: boolean;
      /** A turn refused at a limit (null: a prompt or another turn end since). */
      limitStop?: LimitStop | null;
    },
  ): void;
  /** The project of a chat (for the trust gate of a send or retry). */
  projectOf(id: SessionId): ProjectId | null;
  /** The account of a chat (its model catalog is the account's). */
  profileOf?(id: SessionId): ProfileId | null;
  /** The chat's stored title ('' when it has none yet). */
  titleOf?(id: SessionId): string;
  /** A new chat started and its first message went out. */
  started?(): void;
  /**
   * A chat just started from `request` and the list does not have it yet: it stands in the list
   * until the list is read again, so its view shows at once.
   */
  listed?(id: SessionId, request: StartRequest): void;
  /** A live turn finished with an answer (the sidebar marks it until the chat is opened). */
  resultArrived?(id: SessionId): void;
  /**
   * The question before a call changes the user's own setup (stores/ownSetup.svelte.ts `run`);
   * without it the call runs as not confirmed, and the core refuses what needs the question.
   */
  ownSetup?<T>(
    profileId: ProfileId | null,
    call: (confirmed: boolean) => Promise<Result<T>>,
  ): Promise<Result<T> | null>;
  /** The first chat of a worktree started, and the worktree's setup is due. */
  setupDue?(worktreeId: WorktreeId, projectId: ProjectId): void;
}

/** Stored statuses of a chat whose process may still run (after a webview reload). */
const LIVE_STATUSES: ReadonlySet<SessionStatus['state']> = new Set([
  'starting',
  'idle',
  'working',
  'blocked',
]);

const outgoing = (text: string, attachments: readonly DraftAttachment[]): OutgoingMessage => ({
  text,
  attachments: attachments.map((a) => ({ name: a.name, mediaType: a.mediaType, dataBase64: a.dataBase64 })),
});

/** A text the user typed elsewhere goes into the composer: the draft, or after it. */
function keepInDraft(session: LiveSession, text: string): void {
  const draft = session.draft.trimEnd();
  session.draft = draft === '' ? text : `${draft}\n\n${text}`;
}

/** Between a message that went back to the composer and what was typed after it went. */
const BACK_GAP = '\n\n';

/**
 * A refused message goes back into the composer: the draft, or before what was typed while it was on
 * its way (New chat's first message too, whose chat takes keys as soon as it shows). One of files
 * alone has no words to put back: the draft stays as it is, with no gap before it.
 */
function putBack(session: LiveSession, text: string): void {
  if (text.trim() === '') return;
  const typed = session.draft.trimStart();
  session.draft = typed === '' ? text : `${text}${BACK_GAP}${typed}`;
}

/** The draft without the message `putBack` put before it; null: it is not there as it was put. */
function withoutPutBack(draft: string, text: string): string | null {
  if (text.trim() === '') return null;
  if (draft === text) return '';
  return draft.startsWith(`${text}${BACK_GAP}`) ? draft.slice(text.length + BACK_GAP.length) : null;
}

export class SessionsStore {
  readonly live = new SvelteMap<SessionId, LiveSession>();
  trust = $state.raw<TrustPrompt | null>(null);

  /** The sub-stores. */
  readonly home: HomeStore;
  readonly cards: CardsStore;
  readonly options: OptionsStore;
  readonly activity: ActivityStore;
  readonly extensions: ExtensionsStore;
  /** The Context panel's part. */
  readonly context: ContextStore;
  readonly alerts: AlertsStore;
  readonly bypass: BypassStore;
  readonly usage: UsageStore;
  /** Branch chat. */
  readonly branches: BranchStore;

  readonly #rt: () => Runtime;
  readonly #hooks: SessionHooks;
  readonly #schedule: Schedule | undefined;
  /** The sub-stores that read chat events, in this order, after this store's own. */
  readonly #parts: readonly SessionPart[];
  /** Readers from outside the session store (`observe`: the attention store), after the parts. */
  readonly #observers: SessionPart[] = [];
  /** What continues after the trust gate: one action, run only on the user's click. */
  #afterTrust: (() => Promise<unknown>) | null = null;
  /** What Cancel in the trust gate keeps of it (a text the user typed elsewhere). */
  #trustCancelled: (() => void) | null = null;
  /** Told when the user trusted a project's folder, or took the project's trust back (`onTrust`). */
  readonly #trustListeners: ((projectId: ProjectId, trusted: boolean) => void)[] = [];

  constructor(rt: () => Runtime, hooks: SessionHooks, schedule?: Schedule) {
    this.#rt = rt;
    this.#hooks = hooks;
    this.#schedule = schedule;
    const ctx: SessionsContext = {
      rt,
      hooks,
      live: this.live,
      ensure: (id) => this.#ensure(id),
      setState: (session, state, reason, ts) => this.#setState(session, state, reason, ts),
      action: (session, action, run) => this.#action(session, action, run),
      control: (session, action, run) => this.#control(session, action, run),
      send: (session, text, attachments, via = 'send') =>
        this.#send(session, text, attachments, via === 'command' ? 'retry' : 'send'),
      askTrust: (projectId, then, resume, sessionId, worktreeId) =>
        this.#askTrust(projectId, then, resume, sessionId, worktreeId),
      onEvents: (batch) => this.#onEvents(batch),
      ownSetup: (id, run) =>
        hooks.ownSetup ? hooks.ownSetup(hooks.profileOf?.(id) ?? null, run) : run(false),
    };
    this.options = new OptionsStore(ctx);
    this.home = new HomeStore(ctx, (id) => this.options.markFable(id));
    this.cards = new CardsStore(ctx);
    this.activity = new ActivityStore(ctx);
    this.extensions = new ExtensionsStore(ctx);
    this.context = new ContextStore(ctx);
    this.alerts = new AlertsStore();
    this.bypass = new BypassStore(ctx, async (id, mode) => {
      await this.options.setPermissionMode(id, mode);
    });
    this.usage = new UsageStore(ctx);
    this.branches = new BranchStore(ctx);
    this.#parts = [
      this.cards,
      this.bypass,
      this.options,
      this.activity,
      this.extensions,
      this.context,
      this.alerts,
    ];
  }

  get available(): boolean {
    return this.#rt().available;
  }

  /** Another reader of every chat's events, after the sub-stores (the attention store). */
  observe(part: SessionPart): void {
    if (!this.#observers.includes(part)) this.#observers.push(part);
  }

  get(id: SessionId): LiveSession | undefined {
    return this.live.get(id);
  }

  #ensure(id: SessionId): LiveSession {
    let session = this.live.get(id);
    if (!session) {
      session = new LiveSession(id, this.#schedule);
      this.live.set(id, session);
    }
    return session;
  }

  // -------------------------------------------------------------------------------------
  // The sub-stores' API, as before

  /** A home-composer start in flight. */
  get starting(): boolean {
    return this.home.starting;
  }
  set starting(value: boolean) {
    this.home.starting = value;
  }

  /** Why the last home-composer start was refused (shown above the composer). */
  get startError(): CommandError | null {
    return this.home.startError;
  }
  set startError(value: CommandError | null) {
    this.home.startError = value;
  }

  /** The card the Inbox asked to show (scrolled into view and focused once). */
  get focusRequest(): string | null {
    return this.cards.focusRequest;
  }
  set focusRequest(value: string | null) {
    this.cards.focusRequest = value;
  }

  /** Each account's model catalog as its CLI last reported it (the home composer's list). */
  get profileModels(): SvelteMap<ProfileId, ModelInfo[]> {
    return this.options.profileModels;
  }

  /** Every card that waits for the user, oldest first (the Inbox). */
  get inbox(): CardEntry[] {
    return this.cards.inbox;
  }

  start(request: StartRequest): Promise<SessionId | null> {
    return this.home.start(request);
  }

  /** Starts a chat and sends its first message on one click; the refusal is the caller's (the hand-off). */
  launch(request: StartRequest): Promise<Result<SessionId>> {
    return this.home.launch(request);
  }

  /**
   * The chat went on in another account, or back: what its view knew of
   * the account it left goes (the model catalog, the process's extensions and commands), its stored
   * options come again, and the chat list follows. The bypass opt-in follows the move's own events
   * (none in the other account, the one it had after an undo: the bypass sub-store).
   */
  async moved(id: SessionId): Promise<void> {
    const session = this.live.get(id);
    if (session) {
      session.models = [];
      session.effective = null;
      session.init = null;
      session.refusal = null;
      session.parts.extensions = new SessionExtensions();
      session.parts.bypass.restartPending = false;
      session.parts.bypass.flag = null;
      const options = await call(() => this.#rt().sessions.options(id));
      if (options.status === 'ok') session.options = options.data;
    }
    await this.#hooks.reloadSessions();
  }

  dismissStartError(): void {
    this.home.dismissStartError();
  }

  /** Branch chat on the dialog's button (stores/branch.svelte.ts). */
  branch(request: BranchRequest): Promise<Result<SessionId> | null> {
    return this.branches.branch(request);
  }

  loadProfileModels(profileId: ProfileId): Promise<void> {
    return this.options.loadProfileModels(profileId);
  }

  /** The model menu of an account without a known catalog, opened by the user: its CLI names it. */
  checkProfileModels(profileId: ProfileId): Promise<void> {
    return this.options.checkProfileModels(profileId);
  }

  catalog(session: LiveSession | undefined, profileId: ProfileId | null): ModelInfo[] {
    return this.options.catalog(session, profileId);
  }

  setModel(id: SessionId, model: string | null): Promise<void> {
    return this.options.setModel(id, model);
  }

  setPermissionMode(id: SessionId, mode: ChatMode): Promise<boolean> {
    return this.options.setPermissionMode(id, mode);
  }

  /**
   * The mode an approved plan goes on in, on the same click. One that could not be
   * set is the composer's notice: the CLI's reason, else `notSet` (another pick was on its way).
   */
  async setModeAfterPlan(id: SessionId, mode: ChatMode, notSet: string): Promise<boolean> {
    if (await this.options.setPermissionMode(id, mode)) return true;
    const session = this.live.get(id);
    if (session && session.actionError === null)
      session.actionError = { kind: 'refused', code: 'modeNotChanged', message: notSet };
    return false;
  }

  applySettings(id: SessionId, settings: EffortSettings): Promise<void> {
    return this.options.applySettings(id, settings);
  }

  removeFolder(id: SessionId, folder: string): Promise<boolean> {
    return this.options.removeFolder(id, folder);
  }

  card(requestId: string): CardEntry | undefined {
    return this.cards.card(requestId);
  }

  cardForTool(toolUseId: string): CardEntry | undefined {
    return this.cards.forTool(toolUseId);
  }

  answer(requestId: string, answer: InteractionAnswer): Promise<boolean> {
    return this.cards.answer(requestId, answer);
  }

  requestFocus(requestId: string): void {
    this.cards.requestFocus(requestId);
  }

  /**
   * What Search found in a chat for its view to show (`reveal`): its transcript takes it once it has
   * the row of the stored event.
   */
  revealing = $state.raw<{ id: SessionId; target: RevealTarget } | null>(null);

  refreshCards(sessionId: SessionId | null): Promise<void> {
    return this.cards.refresh(sessionId);
  }

  // -------------------------------------------------------------------------------------
  // Open, send

  /**
   * The chat view shows a chat: its stored events replay into the conversation, then live
   * ones follow (one channel per chat and run). Reads only; nothing reaches the CLI.
   */
  async open(id: SessionId): Promise<void> {
    // Views ask while they run; the chat's state is made after that. A derived made while a
    // component runs holds that component's context, and so the whole view, for as long as the
    // derived lives: the state, with its deriveds, lives as long as the app.
    await Promise.resolve();
    const session = this.#ensure(id);
    if (session.attached || !this.available) return;
    session.attached = true;
    // The replay rebuilds its cards: which are open is known once the runtime said after it.
    session.cardsKnown = false;
    // The chips show the stored options at once, before a long replay ends.
    void this.options.loadStored(session);
    // A runtime that ends its replay with `replayDone` gets the replay's meaning applied
    // there (large batches can arrive after the call resolved).
    const marker = this.#rt().replayMarker === true;
    session.replaying = marker;
    const result = await call(() =>
      this.#rt().sessions.attachEvents(id, session.lastSeq, (batch) => this.#onEvents(batch)),
    );
    if (result.status === 'error') {
      session.attached = false;
      session.replaying = false;
      session.cardsKnown = true;
      session.attachError = result.error;
      return;
    }
    session.attachError = null;
    if (marker) return;
    session.running = result.data;
    session.loaded = true;
    // The replay rebuilt every card of the chat's history; those the runtime has open stay.
    await this.cards.settle(session);
  }

  /**
   * The user is about to open a chat (a press on its row, a row of Search highlighted a moment): its
   * stored events are read now, so it is there when it opens. Reads only; nothing reaches the CLI.
   */
  readAhead(id: SessionId): void {
    if (this.available && this.live.get(id)?.attached !== true) void this.open(id);
  }

  /**
   * The chats that still run after a webview reload (their stored status is a live one):
   * each is attached as the chat view would attach it, so their cards, background counts
   * and finished turns are known without opening them. One at a
   * time, the chat on screen first. Reads only: nothing is written to any CLI.
   */
  async attachRunning(
    chats: readonly { session: { id: SessionId; status: SessionStatus } }[],
    first: SessionId | null = null,
  ): Promise<SessionId[]> {
    if (!this.available) return [];
    const live = chats
      .filter((c) => LIVE_STATUSES.has(c.session.status.state))
      .map((c) => c.session.id)
      .sort((a, b) => Number(b === first) - Number(a === first));
    const attached: SessionId[] = [];
    for (const id of live) {
      if (this.live.get(id)?.attached) continue;
      await this.open(id);
      if (this.live.get(id)?.attached) attached.push(id);
    }
    return attached;
  }

  /**
   * Reload on a chat whose events could not be read: the same read again, on the
   * user's click. Nothing reaches the CLI.
   */
  async reload(id: SessionId): Promise<void> {
    const session = this.live.get(id);
    if (!session || session.attached) return;
    await this.open(id);
  }

  /** The replay ended (`replayDone`): what it means for the chat now. */
  #replayDone(session: LiveSession, e: Extract<ChatEvent, { type: 'replayDone' }>): void {
    session.replaying = false;
    session.loaded = true;
    session.running = e.running;
    if (
      !e.running &&
      (session.state === 'starting' || session.state === 'working' || session.state === 'needsYou')
    )
      this.#setState(session, 'exited', null, e.ts);
    // The replay rebuilt every card of the chat's history; those the runtime has open stay.
    void this.cards.settle(session);
  }

  /** Enter in the composer: the draft and its attachments go to the CLI. */
  async send(id: SessionId): Promise<boolean> {
    const session = this.live.get(id);
    if (!session || session.sending) return false;
    const text = session.draft;
    const attachments = session.attachments;
    if (text.trim() === '' && attachments.length === 0) return false;
    // The box clears; a refused send puts the text back.
    session.draft = '';
    return this.#send(session, text, attachments);
  }

  /**
   * Sends one message: what the user wrote for it, the composer's draft, New chat's first message or
   * a fork's (`send`, which goes back before what was typed meanwhile); the user's last message again,
   * a session command or a message the app wrote for the user's click ("Cancel this schedule")
   * (`retry`, which never touches the draft but to fill an empty box); or a text the user typed
   * elsewhere (`kept`: a plan card's feedback, which has no other place; one that cannot go is kept
   * in the draft). A refusal that needs the folder's trust opens the trust gate, which continues
   * exactly this send on "Trust": the same text, with the same files.
   */
  async #send(
    session: LiveSession,
    text: string,
    attachments: DraftAttachment[],
    via: 'send' | 'retry' | 'kept' = 'send',
  ): Promise<boolean> {
    session.sending = true;
    session.refusal = null;
    const retry = via !== 'send';
    /**
     * The text goes back where the user finds it again: a sent one before what was typed meanwhile,
     * a kept one after the draft, a retried one to an empty box (its message stays in the chat).
     */
    const giveBack = () => {
      if (via === 'kept') keepInDraft(session, text);
      else if (via === 'send') putBack(session, text);
      else if (session.draft === '') session.draft = text;
    };
    // The message shows at once and its files leave the box; a refused send puts both back.
    // Sent while a turn runs, it waits after the conversation until that turn ends.
    const local: UserItem = session.timeline.addLocal(
      text,
      attachments.map((a) => {
        // Only an image has a picture; a PDF or a text file is a chip with its name.
        const image = a.mediaType.startsWith('image/');
        return {
          kind: image ? 'image' : 'file',
          name: a.name,
          mediaType: a.mediaType,
          url: image ? a.url : null,
        };
      }),
      Date.now(),
      session.working,
    );
    session.attachments = session.attachments.filter((a) => !attachments.includes(a));
    session.parts.view.lastSent = { text, attachments };
    session.parts.view.files.set(local, attachments);
    try {
      const result = await call(() => this.#rt().sessions.send(session.id, outgoing(text, attachments)));
      if (result.status === 'error') {
        session.timeline.removeLocal(local);
        if (needsTrust(result.error)) {
          // A send's text and files go back as a refused one's do; "Trust" sends exactly them again.
          if (!retry) {
            putBack(session, text);
            session.attachments = [...attachments, ...session.attachments];
          }
          const project = this.#hooks.projectOf(session.id);
          if (!project) {
            if (via === 'kept') keepInDraft(session, text);
          } else if (via === 'kept')
            this.#askTrust(
              project,
              'retry',
              () => this.#resend(session, text),
              session.id,
              null,
              () => keepInDraft(session, text),
            );
          else
            this.#askTrust(
              project,
              via,
              () =>
                retry ? this.#retry(session, text, attachments) : this.#sendBack(session, text, attachments),
              session.id,
            );
          return false;
        }
        giveBack();
        session.attachments = [...attachments, ...session.attachments];
        session.refusal = result.error;
        return false;
      }
      if (result.data.held) {
        // Nothing was written (an internal error): the text goes back, with the reason.
        session.timeline.removeLocal(local);
        giveBack();
        session.attachments = [...attachments, ...session.attachments];
        session.refusal = { kind: 'refused', code: result.data.reason, message: result.data.reason ?? '' };
        return false;
      }
      // The bubble is confirmed by its `userPrompt`'s id from now on.
      if (result.data.itemId) session.timeline.bindLocal(local, result.data.itemId);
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

  /**
   * A session command from the chat menu (Compact now, Recap, the goal chip's
   * Clear), sent on that click as the user's visible message. The draft stays as it is; a
   * refusal shows like a send's, and the trust gate continues this same text. `keep`: the user
   * typed it elsewhere (a plan card's feedback) and it has no other place: what
   * cannot go now (another send on its way, a refusal, Cancel in the trust gate) is kept in the
   * draft, after what is there.
   */
  async sendText(id: SessionId, text: string, keep = false): Promise<boolean> {
    const session = this.#ensure(id);
    if (text.trim() === '') return false;
    if (session.pending || session.sending) {
      if (keep) keepInDraft(session, text);
      return false;
    }
    return keep ? this.#resend(session, text) : this.#send(session, text, [], 'retry');
  }

  /**
   * A sent message that went back to the composer for the trust gate goes again on "Trust": exactly
   * its text, with its files, taken out of the draft where it went back; what was typed after it stays.
   */
  async #sendBack(session: LiveSession, text: string, attachments: DraftAttachment[]): Promise<boolean> {
    if (session.sending) return false;
    const rest = withoutPutBack(session.draft, text);
    if (rest !== null) session.draft = rest;
    return this.#send(session, text, attachments);
  }

  /** A kept text again (its continuation after the trust gate). */
  async #resend(session: LiveSession, text: string): Promise<boolean> {
    session.pending = 'retry';
    try {
      return await this.#send(session, text, [], 'kept');
    } finally {
      session.pending = null;
    }
  }

  editDraft(id: SessionId, text: string): void {
    const session = this.#ensure(id);
    session.draft = text;
    session.refusal = null;
    session.parts.view.typedAt = Date.now();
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
  // The profile cap: its refusal lists the same account's idle chats

  /** The account of a chat (its cap refusal names only that account, hard constraint 5). */
  profileOf(id: SessionId): ProfileId | null {
    return this.#hooks.profileOf?.(id) ?? null;
  }

  /**
   * The cap refusal's list: the account's running chats that may be closed now (no turn,
   * card, pending request or background work). A read; nothing reaches a CLI.
   */
  idleChats(profileId: ProfileId): Promise<Result<IdleChat[]>> {
    return call(() => this.#rt().sessions.idleChats(profileId));
  }

  /**
   * "Stop idle chats of <account>" on a refused send (the user's click): the checked
   * chats' input closes, then this chat's message goes out again, once, as part of the
   * same click. Nothing closes or retries otherwise (hard constraint 4).
   */
  async stopIdleAndSend(id: SessionId, profileId: ProfileId, chats: SessionId[]): Promise<boolean> {
    const session = this.live.get(id);
    if (!session || session.pending || session.sending || chats.length === 0) return false;
    session.pending = 'stopIdle';
    try {
      const result = await call(() => this.#rt().sessions.stopIdle(profileId, chats));
      if (result.status === 'error') {
        session.refusal = result.error;
        return false;
      }
      session.refusal = null;
    } finally {
      session.pending = null;
    }
    return this.send(id);
  }

  /** The same for a refused start in the home composer: the start runs once more. */
  stopIdleAndStart(chats: SessionId[]): Promise<SessionId | null> {
    return this.home.stopIdleAndStart(chats);
  }

  // -------------------------------------------------------------------------------------
  // Controls: each is the user's click or key

  /**
   * Stop of a chat (the composer's button, Ctrl+.): the turn first; without one the chat's agents.
   * Commands in the background run on.
   */
  async stopWork(id: SessionId): Promise<boolean> {
    const session = this.live.get(id);
    if (!session || this.#stopping(session)) return false;
    if (session.working) {
      // The question that lists what would end with the turn: its "Stop all" takes the Stop.
      if (this.#confirmFirst(session, 'interrupt')) return false;
      return this.#pressStop(session, 'turn', () => this.#interruptNow(session));
    }
    const agents = session.parts.activity.stoppable.filter((task) => isAgentWork(task.kind));
    if (agents.length === 0) return false;
    return this.#pressStop(session, 'agents', async () => {
      let stopped = false;
      for (const task of agents) if (await this.stopTask(id, task.taskId)) stopped = true;
      return stopped;
    });
  }

  /** A Stop was taken of what a Stop would stop now, and it has not ended: another press waits. */
  #stopping(session: LiveSession): boolean {
    const press = session.parts.view.stopAt;
    return press !== null && press.what === stopTarget(session);
  }

  /**
   * Stop is pressed on `what`: the composer's Stop waits (a spinner, "Stop now" after a while)
   * until that ends. A Stop the CLI did not take leaves the button as it was; one it did not answer
   * at all (`interruptUnanswered`: it may hang) stays pressed, so the button offers "Stop now".
   */
  async #pressStop(
    session: LiveSession,
    what: 'turn' | 'agents',
    run: () => Promise<boolean>,
  ): Promise<boolean> {
    const view = session.parts.view;
    const press = { at: Date.now(), what };
    view.stopAt = press;
    const ok = await run();
    const unanswered = session.actionError?.code === 'interruptUnanswered';
    if (!ok && !unanswered && view.stopAt === press) view.stopAt = null;
    return ok;
  }

  /**
   * "Stop now": Stop was pressed and nothing ended for a while. The chat's process ends; its next
   * message resumes it.
   */
  async stopNow(id: SessionId): Promise<boolean> {
    const session = this.live.get(id);
    if (!session?.running) return false;
    const ok = await this.#stopNow(session, true);
    if (ok) session.parts.view.stopAt = null;
    return ok;
  }

  /**
   * "Stop all" in the Inbox, on its click: per chat the interrupt of its turn when one runs, then
   * the Stop of each agent listed, children before their parents. Background commands, watchers
   * and schedules run on: every process declares `perTaskStopAffordance`, so the interrupt ends
   * only the turn. A turn or a task that ended meanwhile counts as stopped.
   */
  async stopAllRunning(
    targets: readonly { chatId: SessionId; turn: boolean; taskIds: readonly string[] }[],
  ): Promise<StopResult> {
    const out: StopResult = { sent: 0, failed: 0, error: null };
    const refused = (error: CommandError) => {
      out.failed += 1;
      out.error ??= error;
    };
    for (const target of targets) {
      const session = this.live.get(target.chatId);
      if (!session) {
        // It left this window since the question listed it (it was archived or removed).
        if (target.turn || target.taskIds.length > 0)
          refused({ kind: 'notFound', code: 'notAttached', message: 'The chat is not open any more.' });
        continue;
      }
      if (target.turn && session.working) {
        if (await this.#interruptNow(session)) out.sent += 1;
        else
          refused(
            session.actionError ?? {
              kind: 'refused',
              code: 'busy',
              message: 'The chat is busy with another request.',
            },
          );
      } else if (target.turn) out.sent += 1;
      const tasks = await this.activity.stopMany(session, target.taskIds);
      out.sent += tasks.sent;
      out.failed += tasks.failed;
      out.error ??= tasks.error;
    }
    return out;
  }

  /**
   * The control-protocol interrupt. With `perTaskStopAffordance` it spares the
   * background tasks. A process without it ends them, so the question that lists what ends
   * opens instead and nothing is written until "Stop all".
   */
  async interrupt(id: SessionId): Promise<boolean> {
    const session = this.live.get(id);
    if (!session?.working) return false;
    if (this.#confirmFirst(session, 'interrupt')) return false;
    return this.#interruptNow(session);
  }

  /**
   * Stop in the chat menu: the process ends; the next message resumes the chat. While
   * background work, a watcher or a scheduled job would end with it, it confirms first.
   */
  async stop(id: SessionId): Promise<boolean> {
    const session = this.live.get(id);
    if (!session?.running) return false;
    if (this.#confirmFirst(session, 'stop')) return false;
    return this.#stopNow(session, false);
  }

  /**
   * Stop on the "finishing background work" refusal: its sentence says what ends; the
   * process ends through its job (its input is closed already).
   */
  async endBackgroundWork(id: SessionId): Promise<boolean> {
    const session = this.live.get(id);
    if (!session) return false;
    const ok = await this.#stopNow(session, true);
    if (ok) session.refusal = null;
    return ok;
  }

  /** "Stop all" in the open question: the listed tasks' Stops, then the Stop it stood for. */
  async confirmStop(id: SessionId): Promise<boolean> {
    const session = this.live.get(id);
    if (!session) return false;
    return this.activity.confirmStop(session, (action) =>
      action === 'interrupt'
        ? this.#pressStop(session, 'turn', () => this.#interruptNow(session))
        : this.#stopNow(session, false),
    );
  }

  /** Cancel in the open question: nothing is written. */
  cancelStop(id: SessionId): void {
    const session = this.live.get(id);
    if (session) this.activity.cancelStop(session);
  }

  /** Stop on one task (an agent's or command's view): `session_stop_task` on the click. */
  async stopTask(id: SessionId, taskId: string): Promise<boolean> {
    const session = this.live.get(id);
    if (!session) return false;
    return this.activity.stopTask(session, taskId);
  }

  /** The chat that runs a background task (a block knows its task id, not its chat). */
  taskOwner(taskId: string | null, toolUseId: string | null = null): LiveSession | null {
    if (!taskId && !toolUseId) return null;
    for (const session of this.live.values())
      if (session.parts.activity.taskOf(taskId, toolUseId)) return session;
    return null;
  }

  /**
   * The chat's view goes to what Search or a panel found: the words Search found in a message or an
   * answer (by its stored event, `revealing` until the transcript has its row), or a call by its key.
   * What folds it opens.
   */
  reveal(id: SessionId, what: RevealTarget | { key: string }): void {
    if ('key' in what) {
      const session = this.#ensure(id);
      session.parts.view.show(topKey((key) => session.timeline.get(key), what.key));
      return;
    }
    this.revealing = { id, target: what };
  }

  /** The pending wakeup or cron a call scheduled (its row says when it fires next). */
  jobForTool(toolUseId: string): ScheduledJob | null {
    for (const session of this.live.values()) {
      const job = session.parts.activity.schedule.find((j) => j.toolUseId === toolUseId);
      if (job) return job;
    }
    return null;
  }

  /** Opens the confirm when `action` would end background work; true when it did. */
  #confirmFirst(session: LiveSession, action: 'interrupt' | 'stop'): boolean {
    const confirm = this.activity.confirmFor(session, action);
    if (!confirm) return false;
    session.parts.activity.confirm = confirm;
    return true;
  }

  #interruptNow(session: LiveSession): Promise<boolean> {
    return this.#action(session, 'interrupt', () => this.#rt().sessions.interrupt(session.id));
  }

  #stopNow(session: LiveSession, force: boolean): Promise<boolean> {
    return this.#action(session, 'stop', () => this.#rt().sessions.stop(session.id, force));
  }

  /**
   * "Try again" after a failed turn: the user's last message again, with its files, on this click
   * (the runtime starts a chat again on its next message). Files of an earlier run of Monolith are
   * not kept as they were sent: the text goes back to the composer instead.
   */
  async retry(id: SessionId): Promise<boolean> {
    const session = this.#ensure(id);
    if (session.pending || session.sending) return false;
    const last = session.timeline.lastUserMessage();
    if (!last) return false;
    const sent = session.parts.view.lastSent;
    if (sent && sent.text === last.text && sent.attachments.length === last.attachments.length)
      return this.#retry(session, sent.text, [...sent.attachments]);
    if (last.attachments.length > 0 || last.text.trim() === '') {
      if (session.draft.trim() === '') session.draft = last.text;
      return false;
    }
    return this.#retry(session, last.text, []);
  }

  /** Sends the message again (Try again, or its continuation after the trust gate). */
  async #retry(session: LiveSession, text: string, attachments: DraftAttachment[]): Promise<boolean> {
    session.pending = 'retry';
    try {
      return await this.#send(session, text, attachments, 'retry');
    } finally {
      session.pending = null;
    }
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
    const result = await this.#control(session, action, run);
    return result?.status === 'ok';
  }

  async #control<T>(
    session: LiveSession,
    action: SessionAction,
    run: () => Promise<Result<T>>,
  ): Promise<Result<T> | null> {
    if (session.pending) return null;
    session.pending = action;
    session.actionError = null;
    session.failedAction = null;
    try {
      const result = await call(run);
      if (result.status === 'error') {
        session.actionError = result.error;
        session.failedAction = action;
      }
      return result;
    } finally {
      session.pending = null;
    }
  }

  dismissActionError(id: SessionId): void {
    const session = this.live.get(id);
    if (!session) return;
    session.actionError = null;
    session.failedAction = null;
  }

  // -------------------------------------------------------------------------------------
  // The trust gate

  /**
   * Opens the trust gate from a user action outside a start or send (the worktree dialog's
   * "Review folder…"); `resume` runs only on "Trust".
   */
  askTrust(
    projectId: ProjectId,
    then: TrustPrompt['then'],
    resume: () => Promise<unknown>,
    sessionId: SessionId | null = null,
    worktreeId: WorktreeId | null = null,
  ): void {
    this.#askTrust(projectId, then, resume, sessionId, worktreeId);
  }

  #askTrust(
    projectId: ProjectId,
    then: TrustPrompt['then'],
    resume: () => Promise<unknown>,
    sessionId: SessionId | null = null,
    worktreeId: WorktreeId | null = null,
    cancelled: (() => void) | null = null,
  ): void {
    // A gate that was open is replaced: what it would have kept is kept now.
    this.#trustCancelled?.();
    this.#afterTrust = resume;
    this.#trustCancelled = cancelled;
    this.trust = { projectId, sessionId, worktreeId, status: null, error: null, busy: true, then };
    void call(() => this.#trustStatus(projectId, sessionId, worktreeId)).then((result) => {
      if (this.trust?.projectId !== projectId) return;
      this.trust =
        result.status === 'ok'
          ? { ...this.trust, status: result.data, busy: false }
          : { ...this.trust, error: result.error, busy: false };
    });
  }

  #trustStatus(projectId: ProjectId, sessionId: SessionId | null, worktreeId: WorktreeId | null) {
    if (worktreeId) return this.#rt().trust.status(projectId, sessionId, worktreeId);
    return sessionId ? this.#rt().trust.status(projectId, sessionId) : this.#rt().trust.status(projectId);
  }

  /**
   * "Trust": records the trust for exactly the fingerprint the user saw, then
   * continues what they were doing (the start, the send), as part of this click.
   */
  async acceptTrust(): Promise<boolean> {
    const prompt = this.trust;
    if (!prompt?.status || prompt.busy) return false;
    this.trust = { ...prompt, busy: true, error: null };
    const fingerprint = prompt.status.fingerprint;
    const result = await call(() =>
      prompt.worktreeId
        ? this.#rt().trust.accept(prompt.projectId, fingerprint, prompt.sessionId, prompt.worktreeId)
        : prompt.sessionId
          ? this.#rt().trust.accept(prompt.projectId, fingerprint, prompt.sessionId)
          : this.#rt().trust.accept(prompt.projectId, fingerprint),
    );
    if (result.status === 'error') {
      // The folder changed while the dialog was open: show what it runs now, ask again.
      const fresh =
        result.error.code === 'trustChanged'
          ? await call(() => this.#trustStatus(prompt.projectId, prompt.sessionId, prompt.worktreeId))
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
    this.#trustCancelled = null;
    this.trust = null;
    for (const listener of this.#trustListeners) listener(prompt.projectId, true);
    await resume?.();
    return true;
  }

  /** The folder's items could not be read: read them again ("Try again"). */
  retryTrust(): void {
    const prompt = this.trust;
    if (!prompt || prompt.busy) return;
    this.trust = { ...prompt, busy: true, error: null };
    void call(() => this.#trustStatus(prompt.projectId, prompt.sessionId, prompt.worktreeId)).then(
      (result) => {
        if (this.trust?.projectId !== prompt.projectId) return;
        this.trust =
          result.status === 'ok'
            ? { ...this.trust, status: result.data, busy: false }
            : { ...this.trust, error: result.error, busy: false };
      },
    );
  }

  /**
   * Hears every "Trust this folder" and "Stop trusting" of the user, wherever it was clicked (the
   * editor's language servers start, or end, then).
   */
  onTrust(listener: (projectId: ProjectId, trusted: boolean) => void): () => void {
    this.#trustListeners.push(listener);
    return () => {
      const at = this.#trustListeners.indexOf(listener);
      if (at >= 0) this.#trustListeners.splice(at, 1);
    };
  }

  /**
   * "Stop trusting" (Settings, Projects): the trust of the project, its worktrees and its chats'
   * mods goes. What runs goes on, except the editor's language servers (`onTrust`); the next start
   * asks.
   */
  async revokeTrust(): Promise<boolean> {
    const prompt = this.trust;
    if (!prompt || prompt.then !== 'settings' || prompt.busy) return false;
    this.trust = { ...prompt, busy: true, error: null };
    const result = await call(() => this.#rt().trust.revoke(prompt.projectId));
    if (result.status === 'error') {
      this.trust = { ...prompt, busy: false, error: result.error };
      return false;
    }
    const resume = this.#afterTrust;
    this.#afterTrust = null;
    this.#trustCancelled = null;
    this.trust = null;
    for (const listener of this.#trustListeners) listener(prompt.projectId, false);
    await resume?.();
    return true;
  }

  /** Cancel: nothing starts; the draft stays where it was, and a text typed elsewhere joins it. */
  cancelTrust(): void {
    const cancelled = this.#trustCancelled;
    this.#afterTrust = null;
    this.#trustCancelled = null;
    this.trust = null;
    cancelled?.();
  }

  // -------------------------------------------------------------------------------------
  // Events

  /**
   * The chat's state. The sidebar row follows live states only (a replay must not move or
   * re-colour it), with the event's own time as its last activity.
   */
  #setState(session: LiveSession, state: ChatState, reason: string | null, ts?: number): void {
    session.state = state;
    session.stateReason = reason;
    // The turn a Stop was taken for ended: the next Stop is a new one (the agents' that run on).
    if (session.parts.view.stopAt?.what === 'turn' && !session.working) session.parts.view.stopAt = null;
    if (!session.replaying) this.#hooks.patchSession(session.id, { status: storedStatus(state), ts });
  }

  #onEvents(batch: SessionEvent[]): void {
    // A local grouping per batch, not state: nothing reads it reactively.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const chat = new Map<LiveSession, ChatEvent[]>();
    const queue = [...batch];
    for (let i = 0; i < queue.length; i++) {
      const raw = queue[i] as SessionEvent;
      const session = this.#ensure(raw.sessionId);
      if (raw.seq > 0) {
        if (session.seen.has(raw.seq)) continue; // delivered twice: applied once
        session.seen.add(raw.seq);
        if (raw.seq > session.lastSeq) session.lastSeq = raw.seq;
      } else if (session.replaying && kindName(raw) !== 'replayDone') {
        // Live frames before the replay's end wait for it.
        session.held.push(raw);
        continue;
      }
      this.#title(session, raw);
      const event = chatEvent(raw);
      if (!event) continue;
      if (event.type === 'userPrompt') this.#untitled(session, event.text);
      this.#onEvent(session, event);
      const list = chat.get(session) ?? [];
      list.push(event);
      chat.set(session, list);
      // The replay ended: the frames that waited come next, below the history. A delta
      // of a block the replay already holds in full is dropped by the timeline.
      if (event.type === 'replayDone' && session.held.length > 0)
        queue.splice(i + 1, 0, ...session.held.splice(0));
    }
    for (const [session, events] of chat) session.timeline.apply(events);
  }

  #title(session: LiveSession, raw: SessionEvent): void {
    const name = kindName(raw);
    if (name !== 'chatRenamed') return;
    const p = raw.payload as Record<string, Value> | null;
    const title = typeof p?.title === 'string' ? p.title.trim() : '';
    if (!title) return;
    session.title = title;
    this.#hooks.patchSession(session.id, { title });
  }

  /**
   * A chat without a title takes the first line of its first prompt
   * (as the runtime stores it), shown at once instead of after the next list reload.
   */
  #untitled(session: LiveSession, text: string): void {
    if (session.title || (this.#hooks.titleOf?.(session.id) ?? 'x') !== '') return;
    const title = titleFrom(text);
    if (!title) return;
    session.title = title;
    this.#hooks.patchSession(session.id, { title });
  }

  /**
   * Session-level facts of one event: the lifecycle here, then each sub-store's own; the
   * conversation itself is the timeline's.
   */
  #onEvent(session: LiveSession, event: ChatEvent): void {
    switch (event.type) {
      case 'replayDone':
        this.#replayDone(session, event);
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
        // A replayed init says the process ran then, not that it runs now.
        if (!session.replaying) session.running = true;
        if (session.state === 'starting' || session.state === null)
          this.#setState(session, 'idle', null, event.ts);
        break;
      case 'status': {
        // An unexpected exit's excerpt (processExited.error) says more than its code.
        const keep = event.reason === 'processExited' && session.state === 'error' && session.stateReason;
        this.#setState(session, event.state, keep ? session.stateReason : event.reason, event.ts);
        if (event.state === 'exited') session.running = false;
        break;
      }
      case 'processStarted':
        if (!session.replaying) {
          session.running = true;
          // A new process runs in the mode it was launched with until its CLI reports one: what
          // the last process reported is not what this one runs (a restart into Bypass).
          if (session.init && event.permissionMode)
            session.init = { ...session.init, permissionMode: event.permissionMode };
        }
        session.exitCode = null;
        break;
      case 'accountMoved':
      case 'accountMoveUndone':
        // A move the view did not make itself (the CLI refused it, another window).
        if (!session.replaying) void this.moved(session.id);
        break;
      case 'turnCompleted':
        // News only when it happens, not when an opened chat replays its history.
        if (!session.replaying) {
          this.#hooks.resultArrived?.(session.id);
          this.#hooks.patchSession(session.id, { limitStop: null });
        }
        break;
      case 'taskEnded':
        // A background agent or command that ended is news too, unless the user stopped it or it
        // is one of the CLI's own.
        if (!session.replaying && !event.ambient && event.status !== 'stopped') {
          this.#hooks.resultArrived?.(session.id);
        }
        break;
      case 'turnFailed':
      case 'userPrompt':
        // A turn refused at a limit stops the chat until the next prompt or turn end, as the
        // core's list derives it from the log (monolith-store `list_sessions`).
        if (!session.replaying)
          this.#hooks.patchSession(session.id, {
            limitStop:
              event.type === 'turnFailed' && event.cause === 'limit'
                ? { resetsAt: event.limit?.resetsAt ?? null, window: event.limit?.window ?? null }
                : null,
          });
        break;
      case 'processExited': {
        session.running = false;
        session.exitCode = event.exitCode;
        this.cards.closeOpen(session, 'sessionEnded');
        const failed =
          !event.stopRequested && !event.idleExit && event.exitCode !== null && event.exitCode !== 0;
        // Monolith's refusal ended it: the chat shows that error, never "exited".
        if (event.refused !== null) {
          this.#setState(session, 'error', session.stateReason ?? event.refused, event.ts);
          break;
        }
        // An error status that came first (a refused start, a failed turn) stays.
        if (!failed && session.state === 'error') break;
        this.#setState(
          session,
          failed ? 'error' : 'exited',
          failed ? (event.error ?? `exit ${event.exitCode}`) : event.idleExit ? 'idle' : null,
          event.ts,
        );
        break;
      }
      default:
        break;
    }
    for (const part of this.#parts) part.onEvent?.(session, event);
    for (const part of this.#observers) part.onEvent?.(session, event);
  }

  /** Forgets a chat's live state. */
  forget(id: SessionId): void {
    this.live.delete(id);
  }
}
