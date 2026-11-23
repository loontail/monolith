// DEV ONLY: an in-memory core for looking at every chat state without a CLI
// (scripts/ui-snapshot.mjs). Loaded only from AppShell inside `if (import.meta.env.DEV)`
// and only when the page URL carries `?devMocks=<flags>`, so production builds contain none
// of it (checked by scripts/check-dev-mocks.mjs on the built assets).
//
// Flags (comma-separated): see FLAGS below. Timers here only simulate the CLI's own pace
// (a reply that streams, a sign-in that finishes in the browser); there is no process.

import type { Api, SessionListItem, Value } from '$lib/ipc/client';
import { bindings, useApi } from '$lib/ipc/client';
import type { EventKind, Profile_Serialize, SessionListItem_Serialize } from '$lib/ipc/bindings';
import { useRuntime } from '$lib/runtime';
import type { EventsHandler, Runtime, SignInHandle } from '$lib/runtime/ports';
import { BufferedTerminal } from '$lib/runtime/terminal';
import type {
  Applied,
  ChatOptions,
  ChatSendResult,
  CliInfo,
  CommandError,
  InteractionRequest,
  ModelInfo,
  ProfileView,
  Result,
  SessionEvent,
  SessionId,
  SessionStatus,
  SettingsApplied,
  TrustItem,
  TrustStatus,
} from '$lib/runtime/types';
import { DEFAULT_OPTIONS } from '$lib/runtime/types';
import { ui } from '$lib/stores';
import { cardHistory, demoHistory, longHistory, reply, Script, type MockEvent } from './chatScripts';
import {
  baseViews,
  CHATS,
  closedCards,
  editCard,
  elicitationCard,
  listItem,
  mockProfile,
  mockView,
  permissionCard,
  planCard,
  PROJECTS,
  questionCard,
  readCard,
  writeCard,
  type MockChat,
} from './fixtures';
import { encode, loginScreen } from '../sampleAnsi';

/** Every flag the mocks understand (unknown ones are ignored). */
export const FLAGS = [
  'empty', // no accounts, no projects, no chats
  'accounts', // accounts in every sign-in state
  'no-existing', // no existing CLI sign-in to adopt
  'signin-mismatch', // Check sign-in finds a Console sign-in
  'signin-changed', // Check sign-in finds another account than the pin
  'signin-notyet', // Check sign-in finds no sign-in yet
  'signin-auto', // the browser sign-in finishes by itself after a moment
  'signin-console', // the CLI asks for a console during the browser sign-in
  'signin-nobrowser', // the runtime has no browser sign-in
  'demo', // m1 has a long, rich history (every kind of row)
  'long', // m1 has about 2,000 messages
  'working', // m1 streams a reply (slowly) when opened
  'starting', // m1 has just started (no init event yet)
  'error', // m5 stopped with an error (Retry)
  'trust', // starts and sends are refused until the folder is trusted
  'trust-changed', // the folder was trusted before with another fingerprint
  'trust-empty', // a folder that runs nothing on its own
  'trust-blocking', // a folder with its own apiKeyHelper: chats are refused there
  'thinking', // m1 thinks for a while when opened (the live thinking row)
  'no-catalog', // the CLI reports no model catalog
  'card-permission',
  'card-read', // a Read outside the folders with a session-only rule (the scope picker)
  'card-edit',
  'card-write',
  'card-question',
  'card-plan',
  'card-elicitation',
  'cards-closed',
  'refusal-cli',
  'refusal-gate',
  'refusal-identity',
  'refusal-bridge',
  'refusal-signin',
  'action-error', // model and mode changes fail
  'cli-old',
  'cli-missing',
  'perf', // m1: long history plus a fast, endless stream (rAF budget)
] as const;

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
/** The data API's result type (its error type differs from the runtime's). */
const okData = <T>(data: T) => ({ status: 'ok' as const, data });
const fail = (code: string, message: string, kind: CommandError['kind'] = 'refused'): Result<never> => ({
  status: 'error',
  error: { kind, code, message },
});
const later = (ms: number, run: () => void) => setTimeout(run, ms);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const REFUSALS: Readonly<Record<string, [string, string, CommandError['kind']]>> = {
  'refusal-cli': [
    'noInstallation',
    'No claude.exe was found (checked PATH and the default install folders).',
    'unavailable',
  ],
  'refusal-gate': ['belowGate', 'claude.exe 2.1.200 is below the required 2.1.330.', 'refused'],
  'refusal-identity': [
    'identityMismatch',
    'auth status reports configDirectory C:\\Users\\<user>\\.claude, not this profile’s folder.',
    'refused',
  ],
  'refusal-bridge': [
    'bridgeUnavailable',
    'The loopback bridge did not start (port bind failed).',
    'unavailable',
  ],
  'refusal-signin': ['notSignedIn', 'The profile Work has no sign-in yet.', 'refused'],
};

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
]);

const kindOf = (name: string): EventKind =>
  (VARIANTS.has(name) ? { type: name } : { type: 'other', value: name }) as EventKind;

const SLASH = [
  'compact',
  'review',
  'init',
  'context',
  'cost',
  'memory',
  'pr-comments',
  'security-review',
  'todos',
];

const TOOLS = ['Read', 'Edit', 'Write', 'Bash', 'Grep', 'Glob', 'Task', 'TodoWrite', 'WebFetch', 'Workflow'];
const ALL_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

/** The model catalog the CLI's `initialize` reports (as the runtime cleaned it). */
export const MOCK_MODELS: ModelInfo[] = [
  {
    value: 'default',
    resolvedModel: 'claude-opus-5-5',
    displayName: 'Default (recommended)',
    description: 'Opus 5.5 · Most capable for complex work',
    supportsEffort: true,
    supportedEffortLevels: [...ALL_LEVELS],
    supportsAdaptiveThinking: true,
    supportsFastMode: true,
    supportsAutoMode: true,
  },
  {
    value: 'fable',
    resolvedModel: 'claude-fable-5-2',
    displayName: 'Fable 5.2',
    description: 'For the hardest, longest-running tasks · may use usage credits',
    supportsEffort: true,
    supportedEffortLevels: [...ALL_LEVELS],
    supportsAdaptiveThinking: true,
    supportsFastMode: true,
    supportsAutoMode: true,
  },
  {
    value: 'opus',
    resolvedModel: 'claude-opus-5-5',
    displayName: 'Opus 5.5',
    description: 'Complex reasoning and long tasks',
    supportsEffort: true,
    supportedEffortLevels: [...ALL_LEVELS],
    supportsAdaptiveThinking: true,
    supportsFastMode: true,
    supportsAutoMode: true,
  },
  {
    value: 'sonnet',
    resolvedModel: 'claude-sonnet-5-5',
    displayName: 'Sonnet 5.5',
    description: 'Everyday coding',
    supportsEffort: true,
    supportedEffortLevels: [...ALL_LEVELS],
    supportsAdaptiveThinking: true,
    supportsFastMode: false,
    supportsAutoMode: true,
  },
  {
    value: 'haiku',
    resolvedModel: 'claude-haiku-5-5',
    displayName: 'Haiku 5.5',
    description: 'Quick, simple tasks',
    supportsEffort: true,
    supportedEffortLevels: ['low', 'medium', 'high'],
    supportsAdaptiveThinking: true,
    supportsFastMode: false,
    supportsAutoMode: false,
  },
];

/** The model id a catalog value runs as. */
const resolved = (model: string | null): string =>
  MOCK_MODELS.find((m) => m.value === (model ?? 'default'))?.resolvedModel ?? model ?? 'claude-opus-5-5';

/** What a started CLI reports first (the init event). */
function initPayload(id: string): Record<string, Value> {
  return {
    vendorSessionId: `vendor-${id}`,
    model: 'claude-opus-5-5',
    permissionMode: 'default',
    cwd: PROJECTS[0]?.path ?? '',
    tools: TOOLS,
    slashCommands: SLASH,
    mcpServers: [{ name: 'issue-tracker', status: 'connected' }],
    apiKeySource: 'none',
  };
}

/** The richer list the CLI reports for the `/` menu (`commandsChanged`). */
const COMMANDS: Value = [
  {
    name: 'compact',
    description: 'Clear the conversation but keep a summary in context',
    argumentHint: '[instructions]',
  },
  { name: 'review', description: 'Review a pull request', argumentHint: null },
  { name: 'init', description: 'Write a CLAUDE.md for this folder', argumentHint: null },
  { name: 'context', description: 'Show what fills the context window', argumentHint: null },
  { name: 'cost', description: 'Show the cost of this conversation', argumentHint: null },
  { name: 'memory', description: 'Edit the memory files', argumentHint: null },
  { name: 'pr-comments', description: 'Show the comments of a pull request', argumentHint: null },
  {
    name: 'security-review',
    description: 'Review the pending changes for security issues',
    argumentHint: null,
  },
  { name: 'todos', description: 'Show the todo list', argumentHint: null },
];

function initScript(id: string, catalog = true): Script {
  const s = new Script(`${id}-init`)
    .add('processStarted', { pid: 4242 }, 0)
    .add('commandsChanged', { commands: COMMANDS }, 100);
  if (catalog) s.add('modelsChanged', { models: MOCK_MODELS as unknown as Value }, 10);
  return s
    .add('settingsReported', { effort: 'medium', ultracode: false }, 40)
    .add('vendorSessionStarted', initPayload(id), 200);
}

class MockSession {
  handlers: EventsHandler[] = [];
  seq = 0;
  events: SessionEvent[] = [];
  running = false;
  state: string = 'idle';
  cards: InteractionRequest[] = [];
  /** What the chat starts with (the stored `chat.options.<id>`). */
  options: ChatOptions = { ...DEFAULT_OPTIONS };
  #timers: ReturnType<typeof setTimeout>[] = [];
  #replies = 0;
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
      payload: e.payload,
      source: 'stream',
      raw: null,
    };
  }

  #track(e: MockEvent): void {
    if (e.kind === 'statusChanged') {
      this.state = String(e.payload.state);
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
      this.#track(e);
      if (e.transient) continue;
      this.events.push(this.#event(e, this.lastTs));
    }
  }

  emit(kind: string, payload: Record<string, Value>, extra: Partial<MockEvent> = {}): void {
    const e: MockEvent = { kind, payload, delay: 0, ...extra };
    this.#track(e);
    const event = this.#event(e, Date.now());
    if (!e.transient) this.events.push(event);
    for (const handler of this.handlers) handler([event]);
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

  init(): void {
    this.emit('commandsChanged', { commands: COMMANDS });
    if (!this.world.flags.has('no-catalog'))
      this.emit('modelsChanged', { models: MOCK_MODELS as unknown as Value });
    this.emit('settingsReported', {
      effort: this.options.effort ?? 'medium',
      ultracode: this.options.ultracode === true,
    });
    this.emit('vendorSessionStarted', {
      vendorSessionId: `vendor-${this.chat.id}`,
      model: resolved(this.options.model),
      permissionMode: this.options.permissionMode ?? 'default',
      cwd: PROJECTS.find((p) => p.id === this.chat.projectId)?.path ?? 'C:\\src',
      tools: TOOLS,
      slashCommands: SLASH,
      mcpServers: [{ name: 'issue-tracker', status: 'connected' }],
      apiKeySource: 'none',
    });
  }

  boot(): void {
    this.running = true;
    this.emit('processStarted', { pid: 4242 });
    this.emit('statusChanged', { state: 'starting' });
  }

  respond(text: string, slow = false): void {
    this.play(reply(this.chat.id, ++this.#replies, text, { slow }));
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

class MockWorld {
  readonly flags: Set<string>;
  readonly now = Date.now();
  views: ProfileView[];
  chats: MockChat[];
  readonly sessions = new Map<SessionId, MockSession>();
  trusted = new Set<string>();
  #nextId = 1;

  constructor(flags: Set<string>) {
    this.flags = flags;
    this.views = flags.has('empty') ? [] : baseViews(this.now, flags.has('accounts'));
    this.chats = flags.has('empty') ? [] : CHATS.map((c) => ({ ...c, status: { ...c.status } }) as MockChat);
    if (!['trust', 'trust-changed', 'trust-empty', 'trust-blocking'].some((f) => flags.has(f)))
      for (const p of PROJECTS) this.trusted.add(p.id);
    if (!flags.has('empty')) this.#seed();
  }

  #session(chat: MockChat): MockSession {
    let s = this.sessions.get(chat.id);
    if (!s) {
      s = new MockSession(chat, this);
      this.sessions.set(chat.id, s);
    }
    return s;
  }

  /** Histories for the seeded chats; which ones run depends on the flags. */
  #seed(): void {
    const f = this.flags;
    const byId = (id: string) => this.chats.find((c) => c.id === id) as MockChat;
    const now = this.now;

    const catalog = !f.has('no-catalog');
    const m1 = this.#session(byId('m1'));
    m1.running = true;
    if (f.has('starting')) {
      m1.record(new Script('m1-start').add('processStarted', { pid: 4242 }, 0).status('starting'));
    } else {
      m1.record(initScript('m1', catalog));
      if (f.has('long') || f.has('perf')) m1.record(longHistory('m1'));
      else
        m1.record(
          demoHistory('m1', {
            permission: { ...permissionCard('m1', now), id: 'mr-demo-perm', expiresAt: null },
          }),
        );
    }

    const m2 = this.#session(byId('m2'));
    const card = f.has('card-permission')
      ? permissionCard('m2', now)
      : f.has('card-read')
        ? readCard('m2', now)
        : f.has('card-edit')
          ? editCard('m2', now)
          : f.has('card-write')
            ? writeCard('m2', now)
            : f.has('card-question')
              ? questionCard('m2', now)
              : f.has('card-plan')
                ? planCard('m2', now)
                : f.has('card-elicitation')
                  ? elicitationCard('m2', now)
                  : null;
    // A card that has waited a minute (its turn started then), not an hour.
    m2.lastTs = now - 120_000;
    m2.record(initScript('m2', catalog));
    m2.record(cardHistory('m2', card));
    if (card && f.has('card-question') && f.has('card-permission'))
      m2.record(new Script('m2-more').card(questionCard('m2', now)));
    if (f.has('cards-closed')) {
      const closed = new Script('m2-closed');
      const [a, b, c] = closedCards('m2', now);
      if (a && b && c) {
        closed.card(a).answered(a.id, 'allow-once', 400);
        closed.card(b).add('interactionClosed', { requestId: b.id, reason: 'expired' }, 400);
        closed.card(c).add('interactionClosed', { requestId: c.id, reason: 'closed' }, 400);
      }
      m2.record(closed);
    }
    m2.running = true;

    // m3: an old chat, not running (the next message resumes it).
    const m3 = this.#session(byId('m3'));
    const s3 = new Script('m3');
    s3.status('idle', 0).user('Sketch the Usage pane: context, tokens and plan limits.');
    s3.text('A first sketch: context as a bar, tokens as a small table, plan limits with “as of” times.');
    s3.turn(6_100, 600, 300, 9_000, 0.03);
    s3.add('processExited', { exitCode: 0, stopRequested: false }, 60_000).status('exited');
    m3.record(s3);

    // m6: a chat from the terminal days (stored PTY events): readable, not continued.
    const m6 = this.#session(byId('m6'));
    m6.record(
      new Script('m6')
        .add('userPrompt', { prompt: 'Update the release checklist for 0.2.' }, 0)
        .add(
          'agentText',
          { text: 'Updated: the checklist now lists the ConPTY pins and the licence report.' },
          4000,
        )
        .add('turnCompleted', {}, 100)
        .add('processExited', { exitCode: 0, stopRequested: true }, 60_000)
        .status('exited'),
    );

    // m4: exited cleanly; m5: stopped with an error.
    const m4 = this.#session(byId('m4'));
    m4.record(
      new Script('m4')
        .status('idle', 0)
        .user('Fix the flaky store migration test.')
        .text('Fixed: the test now waits for the WAL checkpoint.')
        .turn(31_000, 900, 500, 14_000, 0.09)
        .add('processExited', { exitCode: 0, stopRequested: true }, 4000)
        .status('exited'),
    );
    const m5 = this.#session(byId('m5'));
    const s5 = new Script('m5').status('idle', 0).user('Research how the profile sign-in flow works.');
    s5.tool('Bash', 'bash', { command: 'claude auth status --json' }, null);
    s5.add('processExited', { exitCode: 1, stopRequested: false }, 2000);
    s5.add(
      'statusChanged',
      {
        state: 'error',
        reason: 'exit 1: the CLI stopped while reading its settings (unexpected end of JSON)',
      },
      10,
    );
    m5.record(s5);
    if (!f.has('error')) {
      // Without the flag m5 reads as stopped, not failed.
      m5.chat.status = { state: 'failed' };
    }
  }

  /** Live behaviour after the chat view attached (a reply that streams). */
  #afterAttach(s: MockSession): void {
    const f = this.flags;
    if (s.chat.id !== 'm1' || s.handlers.length !== 1) return;
    if (f.has('working')) {
      s.emit(
        'userPrompt',
        {
          text: 'Move the status-line parsing into its own function and add a case for rate_limits.',
          attachments: [],
        },
        { itemId: 'm1-live' },
      );
      s.respond('Move the status-line parsing', true);
    }
    if (f.has('thinking')) {
      s.emit(
        'userPrompt',
        { text: 'Why does the bridge drop the second hook response?', attachments: [] },
        { itemId: 'm1-think' },
      );
      s.emit('statusChanged', { state: 'working' });
      const think = new Script('m1-think').thinkingLive('', 60_000, 18_000);
      s.play(think);
    }
    if (f.has('perf')) {
      s.emit('userPrompt', { text: 'Stream something long.', attachments: [] }, { itemId: 'm1-perf' });
      s.emit('statusChanged', { state: 'working' });
      let n = 0;
      const pump = () => {
        if (!s.running) return;
        s.emit(
          'agentTextDelta',
          {
            messageId: 'perf',
            blockIndex: 1,
            delta:
              `Line ${n} of a long answer with \`code\` and **bold** text. ` + (n % 12 === 11 ? '\n\n' : ''),
          },
          { transient: true },
        );
        n++;
        later(8, pump);
      };
      later(200, pump);
    }
  }

  // -------------------------------------------------------------------------------------
  // The data API

  api(): Api {
    const items = (): SessionListItem[] =>
      this.chats.map((c) => listItem(c, this.views, this.now, this.sessions.get(c.id)?.cards.length ?? 0));
    return {
      ...bindings,
      appInfo: async () =>
        okData({
          name: 'Dardanus',
          version: '0.1.0',
          debug: true,
          dataRoot: 'C:\\Users\\<user>\\AppData\\Local\\Dardanus-dev\\mock',
          storage: 'memory',
          warnings: [],
          build: {
            target: 'x86_64-pc-windows-msvc',
            profile: 'debug',
            tauriVersion: '2.12.5',
            webviewVersion: null,
          },
        }),
      listProfiles: async () =>
        okData(this.views.filter((v) => !v.removed).map((v) => v.profile as Profile_Serialize)),
      listSessions: async () => okData(items() as SessionListItem_Serialize[]),
      projectsList: async () => okData(this.flags.has('empty') ? [] : PROJECTS),
    };
  }

  // -------------------------------------------------------------------------------------
  // The runtime

  runtime(): Runtime {
    const catalogFor = (profileId: string): ModelInfo[] =>
      this.flags.has('no-catalog') ||
      this.views.find((v) => v.profile.id === profileId)?.signIn !== 'signedIn'
        ? []
        : MOCK_MODELS;
    const refusal = Object.keys(REFUSALS).find((f) => this.flags.has(f));
    const refuse = (): Result<never> | null => {
      if (!refusal) return null;
      const [code, message, kind] = REFUSALS[refusal] as [string, string, CommandError['kind']];
      return fail(code, message, kind);
    };
    const viewOf = (id: string) => this.views.find((v) => v.profile.id === id);
    const untrusted = (projectId: string) =>
      this.trusted.has(projectId) ? null : fail('trustRequired', 'The folder is not trusted yet.');

    return {
      available: true,
      replayMarker: true,
      profiles: {
        models: async (profileId) => {
          await wait(80);
          return ok(catalogFor(profileId));
        },
        list: async () => ok(this.views),
        create: async (label, color) => {
          const id = `mocknew${this.#nextId++}`;
          const view = mockView(mockProfile(id, label, color, false, this.now), 'needsSignIn', this.now);
          this.views = [...this.views, view];
          return ok(view);
        },
        signIn: async (profileId, onEvent) => {
          await wait(350);
          if (this.flags.has('signin-nobrowser'))
            return fail('notSupported', 'This runtime has no browser sign-in.', 'unavailable');
          let live = true;
          // The CLI wanted a console: the login ends without a sign-in.
          if (this.flags.has('signin-console'))
            later(700, () => {
              if (!live) return;
              const view = viewOf(profileId);
              onEvent({ type: 'exited', exitCode: 1 });
              if (view) onEvent({ type: 'signIn', profile: { ...view, signIn: 'needsSignIn' } });
            });
          if (this.flags.has('signin-auto'))
            later(1800, () => {
              if (!live) return;
              const view = viewOf(profileId);
              if (!view) return;
              const next: ProfileView = {
                ...view,
                signIn: 'signedIn',
                loginExpiresAt: this.now + 30 * 24 * 60 * 60_000,
                profile: mockProfile(view.profile.id, view.profile.label, view.profile.color, true, this.now),
              };
              this.views = this.views.map((v) => (v.profile.id === profileId ? next : v));
              onEvent({ type: 'exited', exitCode: 0 });
              onEvent({ type: 'signIn', profile: next });
            });
          const handle: SignInHandle = { cancel: () => (live = false) };
          return ok(handle);
        },
        signInAttach: async () => fail('terminalClosed', 'No such terminal.', 'notFound'),
        loginMode: async () => ok(null),
        loginStart: async (profileId) => {
          const terminal = new BufferedTerminal(
            {
              write: (data) => {
                // The mock "signs in" when the user presses Enter in it.
                if (data.includes('\r')) {
                  terminal.push(encode('\r\n\x1b[32mSigned in (mock).\x1b[0m Press Check sign-in.\r\n'));
                  const view = viewOf(profileId);
                  if (view) view.signIn = 'signedIn';
                } else terminal.push(encode(data));
              },
              resize: () => {},
              close: () => {},
            },
            `login-${profileId}`,
          );
          later(300, () => terminal.push(encode(loginScreen())));
          return ok(terminal);
        },
        loginAttach: async () => fail('terminalClosed', 'No such terminal.', 'notFound'),
        checkSignIn: async (profileId, confirm) => {
          const view = viewOf(profileId);
          if (!view) return fail('notFound', 'No such profile.', 'notFound');
          await wait(300);
          let next: ProfileView;
          if (this.flags.has('signin-mismatch'))
            next = {
              ...view,
              signIn: 'mismatch',
              message:
                'The CLI reports a Console (API key) sign-in; sessions start only with a claude.ai subscription sign-in.',
            };
          else if (this.flags.has('signin-changed') && !confirm)
            next = {
              ...view,
              signIn: 'identityChanged',
              message:
                'This profile was pinned to another organization; the CLI now reports a different one.',
              pendingIdentity: 'mock-fingerprint',
            };
          else if (this.flags.has('signin-notyet') && view.signIn !== 'signedIn')
            next = { ...view, signIn: 'needsSignIn' };
          else
            next = {
              ...view,
              signIn: 'signedIn',
              message: null,
              loginExpiresAt: this.now + 30 * 24 * 60 * 60_000,
              profile: {
                ...mockProfile(view.profile.id, view.profile.label, view.profile.color, true, this.now),
              },
            };
          this.views = this.views.map((v) => (v.profile.id === profileId ? next : v));
          return ok(next);
        },
        adoptDefaultDetect: async () => {
          await wait(250);
          return ok({
            signIn: this.flags.has('no-existing') ? 'signedOut' : 'signedIn',
            message: null,
            loginExpiresAt: this.now + 20 * 24 * 60 * 60_000,
            configDirectory: 'C:\\Users\\<user>\\.claude',
            alreadyAdopted: this.views.some((v) => v.isDefault),
          });
        },
        adoptDefault: async (label, color) => {
          const view = mockView(mockProfile('default', label, color, true, this.now), 'signedIn', this.now);
          this.views = [...this.views, view];
          return ok(view);
        },
        update: async (profileId, label, color) => {
          const view = viewOf(profileId);
          if (!view) return fail('notFound', 'No such profile.', 'notFound');
          const next = { ...view, profile: { ...view.profile, label, color } };
          this.views = this.views.map((v) => (v.profile.id === profileId ? next : v));
          return ok(next);
        },
        logout: async (profileId) => {
          const view = viewOf(profileId);
          if (!view) return fail('notFound', 'No such profile.', 'notFound');
          const next: ProfileView = { ...view, signIn: 'signedOut', loginExpiresAt: null };
          this.views = this.views.map((v) => (v.profile.id === profileId ? next : v));
          return ok(next);
        },
        remove: async (profileId) => {
          this.views = this.views.filter((v) => v.profile.id !== profileId);
          return ok(null);
        },
      },
      sessions: {
        start: async (projectId, profileId, options, onEvents) => {
          await wait(200);
          const refused = refuse() ?? untrusted(projectId);
          if (refused) return refused;
          const chat: MockChat = {
            id: `mnew${this.#nextId++}`,
            projectId,
            profileId,
            title: 'New chat',
            status: { state: 'starting' },
            minutesAgo: 0,
          };
          this.chats = [chat, ...this.chats];
          const s = this.#session(chat);
          s.options = { ...options };
          s.handlers.push(onEvents);
          s.boot();
          return ok({ sessionId: chat.id });
        },
        send: async (sessionId, message) => {
          const s = this.sessions.get(sessionId);
          if (!s) return fail('notFound', 'No such chat.', 'notFound');
          await wait(120);
          if (s.chat.transport === 'pty')
            return fail('terminalSession', 'This chat ran in a terminal; it cannot continue as a chat.');
          const refused = refuse() ?? untrusted(s.chat.projectId);
          if (refused) return refused;
          const resumed = !s.running;
          if (resumed) s.boot();
          const queued = s.state === 'working' || s.state === 'needsYou';
          const itemId = `${sessionId}-live-${this.#nextId++}`;
          s.emit(
            'userPrompt',
            {
              text: message.text,
              attachments: message.attachments.map((a) => ({
                kind: 'image',
                name: a.name,
                mediaType: a.mediaType,
              })),
              queued,
            },
            { itemId },
          );
          if (s.chat.title === 'New chat') {
            s.chat.title = message.text.slice(0, 48) || 'New chat';
            s.emit('titleChanged', { title: s.chat.title });
          }
          if (!queued) {
            later(resumed ? 500 : 60, () => {
              if (resumed || s.state === 'starting') s.init();
              s.respond(message.text);
            });
          }
          return ok<ChatSendResult>({ queued, held: false, reason: null });
        },
        interrupt: async (sessionId) => {
          const s = this.sessions.get(sessionId);
          if (!s || (s.state !== 'working' && s.state !== 'needsYou'))
            return fail('noTurnRunning', 'No turn is running.');
          s.stopPlaying();
          s.emit('turnFailed', { subtype: 'error_during_execution', message: '', interrupted: true });
          s.emit('statusChanged', { state: 'idle' });
          return ok(null);
        },
        stop: async (sessionId) => {
          const s = this.sessions.get(sessionId);
          if (!s?.running) return fail('notRunning', 'The chat is not running.');
          await wait(300);
          s.exit(0, true);
          return ok({ exited: true });
        },
        setModel: async (sessionId, model) => {
          await wait(150);
          if (this.flags.has('action-error'))
            return fail('controlRequestRefused', 'The CLI refused to change the model.');
          const s = this.sessions.get(sessionId);
          if (s) s.options = { ...s.options, model };
          if (s?.running) s.emit('modelChanged', { model: resolved(model), applied: 'now' });
          return ok<Applied>(s?.running ? 'now' : 'nextStart');
        },
        setPermissionMode: async (sessionId, mode) => {
          await wait(150);
          if (this.flags.has('action-error'))
            return fail('controlRequestRefused', 'The mode change was refused.');
          const s = this.sessions.get(sessionId);
          const model = MOCK_MODELS.find((m) => m.value === (s?.options.model ?? 'default'));
          if (mode === 'auto' && s?.running && model && !model.supportsAutoMode)
            return fail(
              'modeRefused',
              'Cannot set permission mode to auto: auto mode unavailable for this model',
            );
          if (s) s.options = { ...s.options, permissionMode: mode };
          if (s?.running) s.emit('permissionModeChanged', { permissionMode: mode, applied: 'now' });
          return ok<Applied>(s?.running ? 'now' : 'nextStart');
        },
        applySettings: async (sessionId, settings) => {
          await wait(150);
          if (this.flags.has('action-error'))
            return fail('settingsRefused', 'The CLI refused the effort change.');
          const s = this.sessions.get(sessionId);
          if (!s) return fail('notFound', 'No such chat.', 'notFound');
          s.options = { ...s.options, effort: settings.effort, ultracode: settings.ultracode };
          const now = s.running;
          const effective = now
            ? { effort: settings.effort ?? 'medium', ultracode: settings.ultracode }
            : null;
          s.emit('effortChanged', {
            effort: settings.effort,
            ultracode: settings.ultracode,
            applied: now ? 'now' : 'nextStart',
            ...(effective ? { effective } : {}),
          });
          return ok<SettingsApplied>({ applied: now ? 'now' : 'nextStart', effective });
        },
        attachEvents: async (sessionId, afterSeq, onEvents) => {
          const s = this.sessions.get(sessionId);
          if (!s) return ok(false);
          const replay = s.events.filter((e) => e.seq > afterSeq);
          onEvents(replay);
          // The end of the replay, as the runtime marks it (chat-structured.md 4).
          onEvents([
            {
              seq: 0,
              ts: Date.now(),
              sessionId,
              turnId: null,
              itemId: null,
              kind: { type: 'other', value: 'replayDone' },
              payload: {
                lastSeq: replay.at(-1)?.seq ?? afterSeq,
                running: s.running,
                options: s.options as unknown as Value,
              },
              source: 'app',
              raw: null,
            },
          ]);
          s.handlers.push(onEvents);
          this.#afterAttach(s);
          return ok(s.running);
        },
        rename: async (sessionId, title) => {
          const s = this.sessions.get(sessionId);
          if (s) s.chat.title = title;
          return ok(null);
        },
      },
      trust: {
        status: async (projectId) => {
          await wait(250);
          return ok(this.#trustStatus(projectId));
        },
        accept: async (projectId) => {
          await wait(200);
          if (this.flags.has('trust-blocking'))
            return fail('projectApiKeyHelper', 'The folder sets an apiKeyHelper.');
          this.trusted.add(projectId);
          return ok(this.#trustStatus(projectId));
        },
      },
      interactions: {
        open: async (sessionId) =>
          ok(
            [...this.sessions.values()]
              .filter((s) => sessionId === null || s.chat.id === sessionId)
              .flatMap((s) => s.cards),
          ),
        answer: async (requestId, answer) => {
          const s = [...this.sessions.values()].find((x) => x.cards.some((c) => c.id === requestId));
          if (!s) return fail('notOpen', 'The request is no longer open.');
          await wait(250);
          s.emit('interactionAnswered', { requestId, optionId: answer.optionId });
          if (s.cards.length === 0) {
            s.emit('statusChanged', { state: 'working' });
            const allowed = answer.optionId !== null && !/deny|decline|keep/u.test(answer.optionId);
            const rest = new Script(`${s.chat.id}-after`);
            // As in the real chat: the approved tool ends at once, then the model is quiet for
            // a few seconds before it thinks (the Working row shows meanwhile).
            const running = [...s.events]
              .reverse()
              .find(
                (e) =>
                  e.kind.type === 'toolCallStarted' ||
                  (e.kind as { value?: string }).value === 'toolCallStarted',
              );
            const toolUseId = (running?.payload as Record<string, Value> | null)?.toolUseId ?? null;
            if (toolUseId && allowed)
              rest.add(
                'toolCallFinished',
                {
                  toolUseId,
                  result: { text: 'test result: ok. 41 passed; 0 failed', truncated: false, bytes: 37 },
                  durationMs: 2100,
                },
                250,
              );
            else if (toolUseId) rest.add('toolCallFailed', { toolUseId, error: 'Denied by the user' }, 100);
            rest.thinkingLive('', 2400, 420, 3200);
            if (allowed) rest.text('Allowed. The tests pass: **41 passed**, none failed.', { stream: true });
            else rest.text('Understood — I won’t run it. Tell me what to do instead.', { stream: true });
            rest.turn(5_200, 300, 120, 8_000, 0.02).status('idle', 20);
            s.play(rest);
          }
          return ok(null);
        },
      },
      cli: {
        status: async () => ok<CliInfo>(this.#cli()),
        runtime: async () =>
          ok({
            bridgePort: 51234,
            bridgeRejected: 0,
            bundledConpty: true,
            relayPresent: true,
            runningSessions: [...this.sessions.values()].filter((s) => s.running).length,
            warnings: [],
          }),
      },
    };
  }

  #trustStatus(projectId: string): TrustStatus {
    const blocking = this.flags.has('trust-blocking');
    const item = (
      kind: TrustItem['kind'],
      name: string,
      detail: string | null,
      source: string,
      warning: string | null = null,
    ): TrustItem => ({ kind, name, detail, source, warning, blocking: false });
    const items: TrustItem[] = this.flags.has('trust-empty')
      ? [item('instructions', 'CLAUDE.md', null, 'CLAUDE.md')]
      : [
          item('hook', 'PreToolUse', 'node .claude/hooks/check-paths.js', '.claude\\settings.json'),
          item(
            'hook',
            'SessionStart',
            'pwsh -File scripts/dev-env.ps1',
            '.claude\\settings.json',
            'sessionStart',
          ),
          item('mcpServer', 'issue-tracker', 'npx -y @acme/tracker-mcp', '.mcp.json'),
          item('plugin', 'formatter@acme-tools', null, '.claude\\settings.json'),
          item('env', 'RUST_LOG', null, '.claude\\settings.local.json'),
          item('env', 'ANTHROPIC_BASE_URL', null, '.claude\\settings.json', 'providerOverride'),
          item('skill', 'release-notes', null, '.claude\\skills'),
          item('instructions', 'CLAUDE.md', null, 'CLAUDE.md'),
        ];
    if (blocking)
      items.unshift({
        ...item('helper', 'apiKeyHelper', 'node scripts/key.js', '.claude\\settings.json', 'credentials'),
        blocking: true,
      });
    return {
      trusted: this.trusted.has(projectId),
      fingerprint: `fp-${projectId}`,
      changed: this.flags.has('trust-changed') && !this.trusted.has(projectId),
      blocking,
      folder: PROJECTS.find((p) => p.id === projectId)?.path ?? null,
      items,
    };
  }

  #cli(): CliInfo {
    const path = 'C:\\Users\\<user>\\.local\\bin\\claude.exe';
    if (this.flags.has('cli-missing'))
      return {
        selected: null,
        version: null,
        gate: '2.1.330',
        meetsGate: false,
        problem: 'No claude.exe was found on PATH or in the default install folders.',
        candidates: [],
        overrideActive: false,
      };
    const old = this.flags.has('cli-old') || this.flags.has('refusal-gate');
    return {
      selected: old ? null : path,
      version: old ? '2.1.200' : '2.1.330',
      gate: '2.1.330',
      meetsGate: !old,
      problem: old ? 'The installed version is below the gate.' : null,
      candidates: [
        { path, version: old ? '2.1.200' : '2.1.330', source: 'PATH', meetsGate: !old },
        {
          path: 'C:\\Users\\<user>\\AppData\\Roaming\\npm\\claude.cmd',
          version: '2.0.14',
          source: 'npm (launcher)',
          meetsGate: false,
        },
      ],
      overrideActive: false,
    };
  }
}

/** Puts the mocks behind `api` and the runtime, then applies `open:<id>` / `panel:<tab>`. */
export async function installDevMocks(scenario: string): Promise<void> {
  if (!import.meta.env.DEV) return;
  const flags = new Set(
    scenario
      .split(',')
      .map((f) => f.trim())
      .filter(Boolean),
  );
  const world = new MockWorld(flags);
  useApi(world.api());
  useRuntime(world.runtime());
  for (const flag of flags) {
    if (flag.startsWith('open:')) {
      const id = flag.slice(5);
      const chat = world.chats.find((c) => c.id === id);
      if (chat) queueMicrotask(() => ui.openChat(chat.id, chat.projectId));
    }
    if (flag.startsWith('panel:')) {
      const tab = flag.slice(6);
      if (tab === 'changes' || tab === 'todos' || tab === 'usage')
        queueMicrotask(() => {
          ui.panelTab = tab;
          ui.panelOpen = true;
        });
    }
  }
}
