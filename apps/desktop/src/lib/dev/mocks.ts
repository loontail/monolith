// DEV ONLY: an in-memory core for looking at every sessions-UI state without a CLI
// (scripts/ui-snapshot.mjs). Loaded only from AppShell inside `if (import.meta.env.DEV)`
// and only when the page URL carries `?devMocks=<flags>`, so production builds contain none
// of it (checked by scripts/check-mocks-absent.mjs on the built assets).
//
// Flags (comma-separated): see FLAGS below. Timers here only simulate the CLI's own pace;
// there is no PTY behind any of it.

import type { Api, SessionListItem, Value } from '$lib/ipc/client';
import { bindings, useApi } from '$lib/ipc/client';
import type { Profile_Serialize, SessionListItem_Serialize } from '$lib/ipc/bindings';
import { useRuntime } from '$lib/runtime';
import type { EventsHandler, Runtime, StartedSession, TerminalSize } from '$lib/runtime/ports';
import { BufferedTerminal } from '$lib/runtime/terminal';
import type {
  CliInfo,
  CommandError,
  InteractionRequest,
  ProfileView,
  Result,
  SendResult,
  SessionEvent,
  SessionId,
  SessionStatus,
  TerminalInfo,
} from '$lib/runtime/types';
import { ui } from '$lib/stores';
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
  writeCard,
  type MockChat,
} from './fixtures';
import { encode, floodChunk, loginScreen, sessionScreen } from './sampleAnsi';

/** Every flag the mocks understand (unknown ones are ignored). */
export const FLAGS = [
  'empty', // no accounts, no projects, no chats
  'accounts', // accounts in every sign-in state
  'no-existing', // no existing CLI sign-in to adopt
  'signin-mismatch', // Check sign-in finds a Console sign-in
  'signin-changed', // Check sign-in finds another account than the pin
  'signin-notyet', // Check sign-in finds no sign-in yet
  'running', // m1 and m2 run (default when a chat flag is given)
  'working', // m1 is mid-turn
  'starting', // m1 has just started (no SessionStart yet)
  'bridge-silent', // m1 reports bridgeSilent
  'card-permission',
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
  'send-held',
  'send-kept',
  'send-written',
  'stop-stuck',
  'cli-old',
  'cli-missing',
  'flood',
] as const;

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
/** The data API's result type (its error type differs from the runtime's). */
const okData = <T>(data: T) => ({ status: 'ok' as const, data });
const fail = (code: string, message: string, kind: CommandError['kind'] = 'refused'): Result<never> => ({
  status: 'error',
  error: { kind, code, message },
});
const later = (ms: number, run: () => void) => setTimeout(run, ms);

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

class MockSession {
  terminal: BufferedTerminal | null = null;
  handlers: EventsHandler[] = [];
  seq = 0;
  events: SessionEvent[] = [];
  status: SessionStatus = { state: 'idle' };
  running = false;
  cards: InteractionRequest[] = [];
  line = '';

  constructor(
    readonly chat: MockChat,
    readonly world: MockWorld,
  ) {}

  emit(kind: SessionEvent['kind'], payload: Record<string, Value> = {}): void {
    const event: SessionEvent = {
      seq: ++this.seq,
      ts: Date.now(),
      sessionId: this.chat.id,
      turnId: null,
      itemId: null,
      kind,
      payload,
      source: 'app',
      raw: null,
    };
    this.events.push(event);
    for (const handler of this.handlers) handler([event]);
  }

  setStatus(status: SessionStatus): void {
    this.status = status;
    this.chat.status = status;
    this.emit({ type: 'statusChanged' }, { status: status as unknown as Value });
  }

  out(text: string): void {
    this.terminal?.push(encode(text));
  }

  openTerminal(): BufferedTerminal {
    const terminal = new BufferedTerminal(
      {
        // Local echo, so typing in the mock terminal visibly does something.
        write: (data) => {
          for (const ch of data) {
            if (ch === '\r') {
              this.out(`\r\n\x1b[2m(mock) you typed: ${this.line}\x1b[0m\r\n> `);
              this.line = '';
            } else if (ch === '\x7f') {
              if (this.line) {
                this.line = this.line.slice(0, -1);
                this.out('\b \b');
              }
            } else if (ch >= ' ') {
              this.line += ch;
              this.out(ch);
            }
          }
        },
        resize: () => {},
        close: () => {},
      },
      `term-${this.chat.id}`,
    );
    this.terminal = terminal;
    return terminal;
  }

  /** A started CLI: the screen, then the session reports itself ready. */
  boot(flags: Set<string>, quick: boolean): void {
    this.running = true;
    this.emit({ type: 'processStarted' }, { cliVersion: '2.1.330', pid: 4242, resumed: false });
    this.status = { state: 'starting' };
    this.emit({ type: 'statusChanged' }, { status: { state: 'starting' } });
    const ready = () => {
      this.out(sessionScreen(this.chat.title));
      this.emit({ type: 'other', value: 'terminalTitle' }, { title: this.chat.title });
      if (flags.has('starting')) return;
      if (flags.has('bridge-silent')) {
        this.emit({ type: 'warning' }, { code: 'bridgeSilent', message: 'no SessionStart after 10 s' });
        return;
      }
      this.emit({ type: 'vendorSessionStarted' }, { source: 'startup' });
      if (this.cards.length > 0) {
        for (const card of this.cards)
          this.emit({ type: 'interactionOpened' }, { request: card as unknown as Value });
        this.setStatus({ state: 'blocked', kind: 'permission' });
      } else if (flags.has('working') && this.chat.id === 'm1') this.setStatus({ state: 'working' });
      else this.setStatus({ state: 'idle' });
    };
    if (quick) ready();
    else later(700, ready);
  }

  exit(code: number): void {
    this.running = false;
    for (const card of this.cards)
      this.emit({ type: 'interactionClosed' }, { requestId: card.id, reason: 'sessionEnded' });
    this.cards = [];
    this.out(`\r\n\x1b[2m(mock) process exited with code ${code}\x1b[0m\r\n`);
    this.emit({ type: 'processExited' }, { exitCode: code, stopRequested: code === 0 });
    this.status = code === 0 ? { state: 'exited' } : { state: 'failed' };
    this.chat.status = this.status;
  }
}

class MockWorld {
  readonly flags: Set<string>;
  readonly now = Date.now();
  views: ProfileView[];
  chats: MockChat[];
  readonly sessions = new Map<SessionId, MockSession>();
  #nextId = 1;

  constructor(flags: Set<string>) {
    this.flags = flags;
    this.views = flags.has('empty') ? [] : baseViews(this.now, flags.has('accounts'));
    this.chats = flags.has('empty') ? [] : CHATS.map((c) => ({ ...c, status: { ...c.status } }) as MockChat);
    const chatFlag = [...flags].some(
      (f) => f.startsWith('card') || ['running', 'working', 'starting', 'bridge-silent', 'flood'].includes(f),
    );
    if (chatFlag && !flags.has('empty')) this.#startRunning();
  }

  #session(chat: MockChat): MockSession {
    let s = this.sessions.get(chat.id);
    if (!s) {
      s = new MockSession(chat, this);
      this.sessions.set(chat.id, s);
    }
    return s;
  }

  #startRunning(): void {
    const m1 = this.chats.find((c) => c.id === 'm1');
    const m2 = this.chats.find((c) => c.id === 'm2');
    if (!m1 || !m2) return;
    const s1 = this.#session(m1);
    s1.openTerminal();
    s1.boot(this.flags, true);
    const s2 = this.#session(m2);
    const now = this.now;
    const f = this.flags;
    if (f.has('card-permission')) s2.cards.push(permissionCard('m2', now));
    if (f.has('card-edit')) s2.cards.push(editCard('m2', now));
    if (f.has('card-write')) s2.cards.push(writeCard('m2', now));
    if (f.has('card-question')) s2.cards.push(questionCard('m2', now));
    if (f.has('card-plan')) s2.cards.push(planCard('m2', now));
    if (f.has('card-elicitation')) s2.cards.push(elicitationCard('m2', now));
    s2.openTerminal();
    s2.boot(this.flags, true);
    if (f.has('cards-closed')) {
      const [a, b, c] = closedCards('m2', now);
      if (a && b && c) {
        for (const card of [a, b, c])
          s2.emit({ type: 'interactionOpened' }, { request: card as unknown as Value });
        s2.emit(
          { type: 'interactionAnswered' },
          { requestId: a.id, optionId: 'allow-once', handedBack: false },
        );
        s2.emit({ type: 'interactionAnswered' }, { requestId: b.id, optionId: null, handedBack: true });
        s2.emit({ type: 'interactionClosed' }, { requestId: c.id, reason: 'expired' });
      }
    }
    if (f.has('flood')) {
      let i = 0;
      const pump = () => {
        if (i >= 500) return;
        for (let k = 0; k < 4; k++) s1.out(floodChunk(i++));
        later(16, pump);
      };
      later(500, pump);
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
    const refusal = Object.keys(REFUSALS).find((f) => this.flags.has(f));
    const refuse = (): Result<never> | null => {
      if (!refusal) return null;
      const [code, message, kind] = REFUSALS[refusal] as [string, string, CommandError['kind']];
      return fail(code, message, kind);
    };
    const started = (s: MockSession, size: TerminalSize, onEvents: EventsHandler): Result<StartedSession> => {
      void size;
      s.handlers.push(onEvents);
      const terminal = s.openTerminal();
      s.boot(this.flags, false);
      return ok({ sessionId: s.chat.id, terminal });
    };
    const viewOf = (id: string) => this.views.find((v) => v.profile.id === id);

    return {
      available: true,
      profiles: {
        list: async () => ok(this.views),
        create: async (label, color) => {
          const id = `mocknew${this.#nextId++}`;
          const view = mockView(mockProfile(id, label, color, false, this.now), 'needsSignIn', this.now);
          this.views = [...this.views, view];
          return ok(view);
        },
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
          await new Promise((r) => setTimeout(r, 250));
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
        start: async (projectId, profileId, size, onEvents) => {
          await new Promise((r) => setTimeout(r, 200));
          const refused = refuse();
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
          return started(this.#session(chat), size, onEvents);
        },
        resume: async (sessionId, size, onEvents) => {
          await new Promise((r) => setTimeout(r, 200));
          const refused = refuse();
          if (refused) return refused;
          const chat = this.chats.find((c) => c.id === sessionId);
          if (!chat) return fail('nothingToResume', 'Nothing to resume.', 'notFound');
          return started(this.#session(chat), size, onEvents);
        },
        terminals: async () =>
          ok(
            [...this.sessions.values()]
              .filter((s) => s.terminal)
              .map((s): TerminalInfo => ({
                terminalId: s.terminal?.id ?? '',
                kind: { type: 'session', sessionId: s.chat.id },
                ended: !s.running,
              })),
          ),
        attachTerminal: async (terminalId) => {
          const s = [...this.sessions.values()].find((x) => x.terminal?.id === terminalId);
          if (!s?.terminal) return fail('terminalClosed', 'No such terminal.', 'notFound');
          return ok(s.terminal);
        },
        attachEvents: async (sessionId, afterSeq, onEvents) => {
          const s = this.sessions.get(sessionId);
          if (!s) return ok(false);
          onEvents(s.events.filter((e) => e.seq > afterSeq));
          s.handlers.push(onEvents);
          return ok(s.running);
        },
        sendText: async (sessionId, text) => {
          const s = this.sessions.get(sessionId);
          if (!s?.running)
            return ok<SendResult>({ outcome: 'held', written: false, reason: 'notRunning', warnings: [] });
          if (this.flags.has('send-held'))
            return ok<SendResult>({ outcome: 'held', written: false, reason: 'dialog', warnings: [] });
          if (this.flags.has('send-written'))
            return ok<SendResult>({
              outcome: 'held',
              written: true,
              reason: 'terminalBlocked',
              warnings: [],
            });
          if (this.flags.has('send-kept') || s.status.state === 'working')
            return ok<SendResult>({
              outcome: 'queued',
              written: this.flags.has('send-kept') ? false : true,
              reason: null,
              warnings: [],
            });
          if (s.status.state !== 'idle')
            return ok<SendResult>({
              outcome: 'held',
              written: false,
              reason: s.cards.length ? 'decisionOpen' : 'notStarted',
              warnings: [],
            });
          s.out(`\r\n> ${text.replace(/\n/g, '\r\n  ')}\r\n`);
          s.emit({ type: 'userPrompt' }, { prompt: text });
          s.setStatus({ state: 'working' });
          later(1500, () => {
            s.out('\x1b[32m▸\x1b[0m Done (mock): nothing was run.\r\n> ');
            s.emit({ type: 'turnCompleted' });
            s.setStatus({ state: 'idle' });
          });
          return ok<SendResult>({
            outcome: 'sent',
            written: true,
            reason: null,
            warnings: text.startsWith('!') ? ['shellMode'] : [],
          });
        },
        interrupt: async (sessionId) => {
          const s = this.sessions.get(sessionId);
          if (s?.status.state !== 'working') return fail('noTurnRunning', 'No turn is running.');
          s.out('\r\n\x1b[2m(mock) interrupted\x1b[0m\r\n> ');
          s.setStatus({ state: 'idle' });
          return ok(null);
        },
        stop: async (sessionId, force) => {
          const s = this.sessions.get(sessionId);
          if (!s?.running) return fail('notRunning', 'The chat is not running.');
          await new Promise((r) => setTimeout(r, 300));
          if (this.flags.has('stop-stuck') && !force) return ok({ exited: false });
          s.exit(force ? 1 : 0);
          return ok({ exited: true });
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
          await new Promise((r) => setTimeout(r, 250));
          s.cards = s.cards.filter((c) => c.id !== requestId);
          s.emit(
            { type: 'interactionAnswered' },
            { requestId, optionId: answer.optionId, handedBack: answer.optionId === null },
          );
          if (s.cards.length === 0)
            s.setStatus(
              answer.optionId === null ? { state: 'blocked', kind: 'dialog' } : { state: 'working' },
            );
          return ok(null);
        },
      },
      cli: {
        status: async () => ok<CliInfo>(this.#cli()),
        runtime: async () =>
          ok({
            bridgePort: 51234,
            bridgeRejected: 0,
            bundledConpty: !this.flags.has('runtime-warnings'),
            relayPresent: true,
            runningSessions: [...this.sessions.values()].filter((s) => s.running).length,
            warnings: this.flags.has('runtime-warnings')
              ? [
                  { code: 'bundledConptyMissing', detail: null },
                  { code: 'devCliOverride', detail: 'fake-claude.exe' },
                ]
              : [],
          }),
      },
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

/** Puts the mocks behind `api` and the runtime, then applies `open:<id>` / `mode:<m>`. */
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
    if (flag.startsWith('mode:')) {
      const mode = flag.slice(5);
      if (mode === 'terminal' || mode === 'chat' || mode === 'split') ui.chatMode = mode;
    }
  }
}
