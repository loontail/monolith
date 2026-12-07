// DEV ONLY. The in-memory core behind the dev mocks: the flags, the accounts, chats and
// trusted folders, and one MockSession per chat that stores and plays events. What each part
// of the app does lives in the area files (registry.ts); this file only joins them.

import type { Api, ProjectItem, Value } from '$lib/ipc/client';
import { bindings } from '$lib/ipc/client';
import { workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import type { EventKind } from '$lib/ipc/bindings';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type {
  ChatOptions,
  InteractionRequest,
  PlanWindow,
  ProfileView,
  Result,
  SessionEvent,
  SessionId,
  SessionStatus,
} from '$lib/runtime/types';
import { currentOs, type Os } from '$lib/platform';
import { DEFAULT_OPTIONS } from '$lib/runtime/types';
import { onOs } from './osPaths';
import { composeRuntime, later, type MockArea } from './registry';
import type { MockEvent, Script } from './script';
import type { MockChat } from './sidebar';

/** Kinds the generated EventKind has as variants; the others go as `other`. */
const VARIANTS = new Set([
  'processStarted',
  'vendorSessionStarted',
  'statusChanged',
  'userPrompt',
  'agentText',
  'toolCallStarted',
  'toolCallFinished',
  'toolCallFailed',
  'interactionOpened',
  'interactionAnswered',
  'interactionClosed',
  'subagentStarted',
  'subagentStopped',
  'taskListChanged',
  'turnCompleted',
  'turnFailed',
  'processExited',
  'warning',
  // The activity's events.
  'backgroundTasksChanged',
  'taskStarted',
  'taskUpdated',
  'taskEnded',
  'taskProgress',
  'toolProgress',
  'sessionStateChanged',
  'scheduleChanged',
  'permissionDenied',
  'toolInputProgress',
  // The extensions' events.
  'mcpStatusChanged',
  'sessionCatalogChanged',
]);

const kindOf = (name: string): EventKind =>
  (VARIANTS.has(name) ? { type: name } : { type: 'other', value: name }) as EventKind;

/** The CLI version the mocks' chats run (the newest fixtures folder's). */
export const MOCK_CLI_VERSION = '2.1.331';

/** What a chat's process starts with. */
export interface StartFacts {
  chatId: string;
  profileId: string;
  cwd: string;
  options: ChatOptions;
  /** It goes on with the conversation it had. */
  resumed: boolean;
  bypass: { optIn: boolean; flag: boolean };
}

/**
 * What the runtime reports when a chat's process starts (adapter `structured/lifecycle.rs`):
 * the account, the CLI, the conversation, the folder and the options it started with.
 */
export function processStartedPayload(f: StartFacts): Record<string, Value> {
  return {
    pid: 4242,
    profileId: f.profileId,
    exe: 'C:\\Users\\<user>\\.local\\bin\\claude.exe',
    cliVersion: MOCK_CLI_VERSION,
    vendorSessionId: `vendor-${f.chatId}`,
    resumed: f.resumed,
    cwd: f.cwd,
    permissionMode: f.options.permissionMode ?? 'default',
    model: f.options.model,
    effort: f.options.effort,
    ultracode: f.options.ultracode === true,
    checklist: true,
    addDirs: f.options.addDirs ?? [],
    forwardSubagentText: true,
    perTaskStopAffordance: true,
    bypass: { ...f.bypass, blocked: null },
    elicitationHook: true,
    extensionChoices: 0,
    fork: null,
  };
}

/** `slow`: how late the core and the workspace answer, ms. */
export const SLOW_MS = 600;

/** `slow`: every answer comes `SLOW_MS` late, as on a busy machine; what answers at once still does. */
export function slowly<T extends object>(api: T): T {
  return new Proxy(api, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        const out: unknown = Reflect.apply(value, target, args);
        if (!(out instanceof Promise)) return out;
        return out.then((answer) => new Promise((done) => setTimeout(() => done(answer), SLOW_MS)));
      };
    },
  });
}

/** `core-down`: the first call of each kind does not reach the core. */
function lateApi(api: Api): Api {
  const asked = new Set<string | symbol>();
  return new Proxy(api, {
    get(target, key) {
      const call = Reflect.get(target, key) as (...args: unknown[]) => Promise<unknown>;
      return (...args: unknown[]) => {
        if (asked.has(key)) return call(...args);
        asked.add(key);
        return Promise.reject(new TypeError('no core'));
      };
    },
  });
}

export class MockSession {
  handlers: EventsHandler[] = [];
  seq = 0;
  events: SessionEvent[] = [];
  /**
   * The latest `taskProgress` of each running task, as the core keeps it (sessions/attach.rs
   * `KeptProgress`): a view that attaches gets it before `replayDone`.
   */
  readonly progress = new Map<string, SessionEvent>();
  running = false;
  state: string = 'idle';
  cards: InteractionRequest[] = [];
  /** What the chat starts with (the stored `chat.options.<id>`). */
  options: ChatOptions = { ...DEFAULT_OPTIONS };
  /** The chat's bypass opt-in (the stored `chat.bypass.<id>`, mocks/bypass.ts). */
  bypassOptIn = false;
  /** The running process got the opt-in's flag (set when it starts). */
  bypassFlag = false;
  /** What runs once the process's work is done (the restart for Bypass, mocks/bypass.ts). */
  afterWork: (() => void) | null = null;
  /** Replies streamed so far (mocks/chat.ts). */
  replies = 0;
  #timers: ReturnType<typeof setTimeout>[] = [];
  /** The CLI's running total of the conversation's cost (each turn end's `totalCostUsd`). */
  #cost = 0;
  /** The process ran before (the next start resumes the conversation). */
  #started = false;
  /** When each thinking block that streams began (`messageId:blockIndex`: its `started` estimate). */
  #thinking = new Map<string, number>();
  /** The CLI's last estimate of each thinking block that streams (`messageId:blockIndex`). */
  #estimates = new Map<string, number>();
  /** Transcript entries named so far: each text's `uuid`. */
  #entries = 0;
  lastTs: number;

  constructor(
    readonly chat: MockChat,
    readonly world: MockWorld,
  ) {
    this.lastTs = world.now - chat.minutesAgo * 60_000 - 3_600_000;
  }

  #event(e: MockEvent, ts: number): SessionEvent {
    return {
      seq: e.transient ? 0 : ++this.seq,
      ts,
      sessionId: this.chat.id,
      turnId: null,
      itemId: e.itemId ?? null,
      kind: kindOf(e.kind),
      payload: this.#complete(e, ts),
      source: 'stream',
      raw: null,
    };
  }

  /**
   * What the runtime and the CLI put in every event of a kind, where a script leaves it out: a
   * process start's facts (the script's fields win), a streamed thinking block's start, length and
   * the CLI's last estimate of it (adapter `stream/assistant.rs`: from its `started` estimate to the
   * block; one of the main conversation that did not stream says what its words make), a text's
   * transcript entry (`uuid`), a turn end's running cost of the conversation (the CLI's
   * `total_cost_usd`).
   */
  #complete(e: MockEvent, ts: number): Record<string, Value> {
    if (e.kind === 'agentText') {
      if ('uuid' in e.payload) return e.payload;
      const n = String(++this.#entries).padStart(12, '0');
      return { ...e.payload, uuid: `00000000-0000-4000-8000-${n}` };
    }
    if (e.kind === 'agentThinking') {
      const key = `${String(e.payload.messageId)}:${String(e.payload.blockIndex)}`;
      const main = e.payload.parentToolUseId === undefined || e.payload.parentToolUseId === null;
      const text = typeof e.payload.text === 'string' ? e.payload.text : '';
      const estimate = this.#estimates.get(key) ?? (text ? Math.round(text.length / 3) : null);
      this.#estimates.delete(key);
      const counted: Record<string, Value> =
        main && estimate !== null && !('estimatedTokens' in e.payload) ? { estimatedTokens: estimate } : {};
      const startedAt = this.#thinking.get(key);
      if (startedAt === undefined) return { ...e.payload, ...counted };
      this.#thinking.delete(key);
      return { ...e.payload, startedAt, durationMs: Math.max(0, ts - startedAt), ...counted };
    }
    if (e.kind === 'processStarted') {
      const facts = processStartedPayload({
        chatId: this.chat.id,
        profileId: this.chat.profileId,
        cwd: this.world.project(this.chat.projectId)?.path ?? 'C:\\src',
        options: this.options,
        // A chat that ran before resumes its conversation.
        resumed: this.#started || this.events.length > 0,
        bypass: { optIn: this.bypassOptIn, flag: this.bypassFlag },
      });
      this.#started = true;
      return { ...facts, ...e.payload };
    }
    const cost = e.payload.costUsd;
    if (e.kind !== 'turnCompleted' || typeof cost !== 'number' || 'totalCostUsd' in e.payload)
      return e.payload;
    this.#cost = Math.round((this.#cost + cost) * 1e6) / 1e6;
    return { ...e.payload, totalCostUsd: this.#cost };
  }

  #track(e: MockEvent, ts: number): void {
    if (e.kind === 'agentThinkingProgress' && e.payload.started === true)
      this.#thinking.set(`${String(e.payload.messageId)}:${String(e.payload.blockIndex)}`, ts);
    if (
      e.kind === 'agentThinkingProgress' &&
      typeof e.payload.estimatedTokens === 'number' &&
      e.payload.estimatedTokens > 0
    )
      this.#estimates.set(
        `${String(e.payload.messageId)}:${String(e.payload.blockIndex)}`,
        e.payload.estimatedTokens,
      );
    if (e.kind === 'statusChanged') {
      this.state = String(e.payload.state);
      const after = this.afterWork;
      if (this.state === 'idle' && after && this.running && this.cards.length === 0) {
        this.afterWork = null;
        later(0, after);
      }
      this.chat.status = (
        this.state === 'needsYou'
          ? { state: 'blocked', kind: 'permission' }
          : this.state === 'error'
            ? { state: 'failed' }
            : { state: this.state }
      ) as SessionStatus;
    }
    if (e.kind === 'interactionOpened') this.cards.push(e.payload.request as unknown as InteractionRequest);
    if (e.kind === 'interactionAnswered' || e.kind === 'interactionClosed')
      this.cards = this.cards.filter((c) => c.id !== e.payload.requestId);
  }

  /** Stores a script as history (it replays on attach), with times spread to the past. */
  record(script: Script): void {
    for (const e of script.events) {
      this.lastTs += e.delay;
      this.#track(e, this.lastTs);
      if (e.transient) continue;
      this.events.push(this.#event(e, this.lastTs));
    }
  }

  emit(kind: string, payload: Record<string, Value>, extra: Partial<MockEvent> = {}): void {
    const e: MockEvent = { kind, payload, delay: 0, ...extra };
    const ts = Date.now();
    this.#track(e, ts);
    const event = this.#event(e, ts);
    if (!e.transient) this.events.push(event);
    this.#keepProgress(e, event);
    for (const handler of this.handlers) handler([event]);
  }

  #keepProgress(e: MockEvent, event: SessionEvent): void {
    const task = typeof e.payload.taskId === 'string' ? e.payload.taskId : null;
    if (e.kind === 'taskProgress' && task) this.progress.set(task, event);
    else if (e.kind === 'taskEnded' && task) this.progress.delete(task);
    else if (e.kind === 'processExited') this.progress.clear();
  }

  /** Plays a script live, at its own pace. */
  play(script: Script, scale = 1): void {
    let at = 0;
    for (const e of script.events) {
      at += e.delay * scale;
      this.#timers.push(later(at, () => this.emit(e.kind, e.payload, e)));
    }
  }

  stopPlaying(): void {
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers = [];
  }

  boot(): void {
    this.running = true;
    // Any folder takes the opt-in's flag (the user's decision of 2026-11-24).
    this.bypassFlag = this.bypassOptIn;
    // Its facts are the session's (`#complete`).
    this.emit('processStarted', {});
    this.emit('statusChanged', { state: 'starting' });
  }

  exit(code: number, stop: boolean): void {
    this.stopPlaying();
    this.running = false;
    for (const card of this.cards)
      this.emit('interactionClosed', { requestId: card.id, reason: 'sessionEnded' });
    this.emit('processExited', { exitCode: code, stopRequested: stop });
    this.emit('statusChanged', { state: code === 0 || stop ? 'exited' : 'error' });
  }
}

export class MockWorld {
  readonly flags: Set<string>;
  readonly now = Date.now();
  projects: ProjectItem[] = [];
  views: ProfileView[] = [];
  chats: MockChat[] = [];
  readonly sessions = new Map<SessionId, MockSession>();
  /** The plan windows each account reported last; an account without any has the demo's. */
  readonly limits = new Map<string, PlanWindow[]>();
  /** Trusted folders, by project id or (a worktree's own folder) worktree id. */
  trusted = new Set<string>();
  /** Folders other than the projects' (worktrees), by the same key. */
  folders = new Map<string, string>();
  /** The command each project's new worktrees run (Settings › Projects, New worktree). */
  readonly runs = new Map<string, string>();
  /** The worktrees made while their project had a command, whose setup has not started. */
  readonly setupsOwed = new Set<string>();
  /** The worktrees whose setup started. */
  readonly setups = new Set<string>();
  /** The worktrees whose first chat answered `setup`, in turn, until the terminal starts it. */
  readonly setupsDue: string[] = [];
  #nextId = 1;
  /**
   * The OS the world pretends to be: the core's (`os-mac`, `os-linux`), else the webview's. The
   * areas write Windows' paths; the ports put in place have this OS's (`paths`).
   */
  readonly os: Os;

  constructor(
    flags: Set<string>,
    readonly areas: readonly MockArea[],
  ) {
    this.flags = flags;
    this.os = flags.has('os-mac') ? 'macos' : flags.has('os-linux') ? 'linux' : currentOs();
    for (const area of areas) area.init?.(this);
    if (flags.has('empty')) return;
    if (flags.has('ref')) for (const area of areas) area.reference?.(this);
    else for (const area of areas) area.seed?.(this);
  }

  /** A port with the paths of the world's OS (osPaths.ts): what is put in place for the page. */
  paths<T>(port: T): T {
    return onOs(port, this.os);
  }

  /** A fresh number for new ids (accounts, chats, live messages). */
  nextId(): number {
    return this.#nextId++;
  }

  /** The chat's session, created on first use. */
  session(chat: MockChat): MockSession {
    let s = this.sessions.get(chat.id);
    if (!s) {
      s = new MockSession(chat, this);
      this.sessions.set(chat.id, s);
    }
    return s;
  }

  chat(id: string): MockChat {
    return this.chats.find((c) => c.id === id) as MockChat;
  }

  project(id: string): ProjectItem | undefined {
    return this.projects.find((p) => p.id === id);
  }

  viewOf(profileId: string): ProfileView | undefined {
    return this.views.find((v) => v.profile.id === profileId);
  }

  /**
   * The first area's refusal of a start or send in this project, if any. A worktree chat
   * passes its worktree id: the worktree's folder has its own trust.
   */
  gate(projectId: string): Result<never> | null {
    for (const area of this.areas) {
      const refused = area.gate?.(this, projectId);
      if (refused) return refused;
    }
    return null;
  }

  /** The chat view attached to a session. */
  attached(s: MockSession): void {
    for (const area of this.areas) area.afterAttach?.(this, s);
  }

  api(): Api {
    const api: Api = Object.assign({ ...bindings }, ...this.areas.map((a) => a.api?.(this) ?? {}));
    const late = this.flags.has('core-down') ? lateApi(api) : api;
    return this.flags.has('slow') ? slowly(late) : late;
  }

  /** The workspace commands: the areas' fakes over the bindings. */
  workspace(): WorkspaceApi {
    const api: WorkspaceApi = Object.assign(
      { ...workspaceBindings },
      ...this.areas.map((a) => a.workspace?.(this) ?? {}),
    );
    return this.flags.has('slow') ? slowly(api) : api;
  }

  runtime(): Runtime {
    const runtime: Runtime = {
      available: true,
      replayMarker: true,
      ...composeRuntime(this.areas.map((a) => a.runtime?.(this) ?? {})),
    };
    if (!this.flags.has('slow')) return runtime;
    // A chat's stored events come `SLOW_MS` late, as from a busy disk.
    const attach = runtime.sessions.attachEvents;
    const attachEvents: typeof attach = (...args) =>
      new Promise((done) => later(SLOW_MS, () => done(attach(...args))));
    return { ...runtime, sessions: { ...runtime.sessions, attachEvents } };
  }
}
