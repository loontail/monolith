import { describe, expect, it, vi } from 'vitest';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import {
  BYPASS_MODE,
  DEFAULT_OPTIONS,
  type InteractionRequest,
  type Result,
  type SessionEvent,
} from '$lib/runtime/types';
import { ActivityStore } from './activity.svelte';
import { CardsStore } from './cards.svelte';
import { ExtensionsStore } from './extensions.svelte';
import { HomeStore, startedRow, titleFrom, type StartRequest } from './home.svelte';
import { OptionsStore } from './options.svelte';
import { SessionsStore } from './sessions.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const ev = (seq: number, kind: string, payload: Record<string, Value> = {}): SessionEvent => ({
  seq,
  ts: seq,
  sessionId: 's1',
  turnId: null,
  itemId: null,
  kind: { type: 'other', value: kind } as SessionEvent['kind'],
  payload,
  source: 'stream',
  raw: null,
});
const request = (id: string): InteractionRequest => ({
  id,
  sessionId: 's1',
  itemId: null,
  kind: { type: 'permission' },
  title: 'Bash',
  payload: {},
  options: [
    { id: 'allow-once', label: 'Allow once', kind: 'allowOnce', scope: null, detail: null, scopes: [] },
  ],
  form: null,
  expiresAt: null,
});

function setup() {
  let handler: EventsHandler = () => {};
  const rt: Runtime = {
    ...notConnected,
    available: true,
    sessions: {
      ...notConnected.sessions,
      attachEvents: vi.fn(async (_id, _after, onEvents) => {
        handler = onEvents;
        return ok(true);
      }),
    },
    interactions: { open: vi.fn(async () => ok([])), answer: vi.fn(async () => ok(null)) },
  };
  const hooks = {
    reloadSessions: vi.fn(async () => {}),
    patchSession: vi.fn(),
    projectOf: vi.fn(() => 'p1'),
    profileOf: vi.fn(() => 'a1'),
  };
  const store = new SessionsStore(
    () => rt,
    hooks,
    (run) => void run,
  );
  return { store, hooks, emit: (...batch: SessionEvent[]) => handler(batch) };
}

describe('session sub-stores', () => {
  it('composes the five sub-stores behind the old API', () => {
    const { store } = setup();
    expect(store.home).toBeInstanceOf(HomeStore);
    expect(store.cards).toBeInstanceOf(CardsStore);
    expect(store.options).toBeInstanceOf(OptionsStore);
    expect(store.activity).toBeInstanceOf(ActivityStore);
    expect(store.extensions).toBeInstanceOf(ExtensionsStore);
    expect(store.profileModels).toBe(store.options.profileModels);
    store.focusRequest = 'r1';
    expect(store.cards.focusRequest).toBe('r1');
    store.home.startError = { kind: 'refused', code: 'x', message: 'x' };
    expect(store.startError?.code).toBe('x');
    store.dismissStartError();
    expect(store.home.startError).toBeNull();
    expect(store.starting).toBe(false);
  });

  it("keeps each chat's state in its parts, behind the same fields", async () => {
    const { store, emit } = setup();
    await store.open('s1');
    const session = store.get('s1');
    if (!session) throw new Error('no session');
    emit(
      ev(1, 'apiRetry', { attempt: 1, maxRetries: 3 }),
      ev(2, 'warning', { code: 'bundledConptyMissing' }),
      ev(3, 'modelsChanged', { models: [{ value: 'opus', displayName: 'Opus' }] }),
      ev(4, 'interactionOpened', { request: request('r1') as unknown as Value }),
      ev(5, 'commandsChanged', { commands: ['review'] }),
    );
    expect(session.parts.activity.retrying).toEqual({ attempt: 1, maxRetries: 3 });
    expect(session.retrying).toBe(session.parts.activity.retrying);
    expect(session.warnings).toEqual(['bundledConptyMissing']);
    expect(session.parts.options.models.map((m) => m.value)).toEqual(['opus']);
    expect(store.profileModels.get('a1')?.map((m) => m.value)).toEqual(['opus']);
    expect(session.parts.cards.cards.map((c) => c.request.id)).toEqual(['r1']);
    expect(session.openCards).toEqual(session.parts.cards.open);
    expect(store.inbox.map((c) => c.request.id)).toEqual(['r1']);
    expect(session.init?.commands.map((c) => c.name)).toEqual(['review']);
    // The setters write the parts.
    session.options = { ...session.options, model: 'haiku' };
    expect(session.parts.options.options.model).toBe('haiku');
    // The lifecycle runs before the parts: an exit closes the cards and clears the retry.
    emit(
      ev(6, 'processExited', { exitCode: 0, stopRequested: true }),
      ev(7, 'statusChanged', { state: 'exited' }),
    );
    expect(session.cards[0]?.status).toBe('sessionEnded');
    expect(session.retrying).toBeNull();
  });
});

describe('the draft’s account', () => {
  it('is picked for its project only, and ends with it or with the chat’s start', () => {
    const { store } = setup();
    const home = store.home;
    home.pickAccount('work1234', 'p1');
    expect(home.pickFor('p1')).toBe('work1234');
    // Another project's draft does not take it.
    expect(home.pickFor('p2')).toBeNull();
    home.inProject('p1');
    expect(home.pickFor('p1')).toBe('work1234');
    // The draft moved: the pick is over, also back in its project.
    home.inProject('p2');
    expect(home.accountPick).toBeNull();
    expect(home.pickFor('p1')).toBeNull();

    home.pickAccount('work1234', 'p1');
    home.draftRequest('p1', 'work1234', 'default').onStarted?.('s9');
    expect(home.accountPick).toBeNull();
  });
});

describe('New chat’s draft', () => {
  const file = {
    id: 'att-1',
    name: 'frame.png',
    mediaType: 'image/png',
    size: 3,
    dataBase64: 'AAA',
    url: 'data:image/png;base64,AAA',
  };
  function starting(start: Runtime['sessions']['start']) {
    const send = vi.fn(async () => ok({ queued: false, held: false, reason: null, itemId: 'u1' }));
    const rt: Runtime = {
      ...notConnected,
      available: true,
      sessions: { ...notConnected.sessions, start, send },
      interactions: { open: vi.fn(async () => ok([])), answer: vi.fn(async () => ok(null)) },
    };
    const store = new SessionsStore(
      () => rt,
      { reloadSessions: vi.fn(async () => {}), patchSession: vi.fn(), projectOf: () => 'p1' },
      (run) => void run,
    );
    return { store, send };
  }

  it('starts with files only (bug N2), and they leave the draft once the chat started', async () => {
    const { store, send } = starting(vi.fn(async () => ok({ sessionId: 'n1', setup: null })));
    const home = store.home;
    home.addAttachments([file]);
    expect(home.sendable).toBe(true);
    expect(await home.startDraft('p1', 'a1', 'default')).toBe('n1');
    expect(send).toHaveBeenCalledWith('n1', expect.objectContaining({ text: '' }));
    expect(home.attachments).toEqual([]);
    // Nothing at all: nothing starts.
    expect(home.sendable).toBe(false);
    expect(await home.startDraft('p1', 'a1', 'default')).toBeNull();
  });

  it('lists the chat it starts at once, named as the core names it from its first message', () => {
    const asked: StartRequest = {
      projectId: 'p1',
      profileId: 'a1',
      options: { ...DEFAULT_OPTIONS, permissionMode: BYPASS_MODE },
      text: '\n  fix the build\u0007 \nand the tests',
      attachments: [],
      worktreeId: 'w1',
      bypass: true,
    };
    const profile = { providerId: 'claude', label: 'Work', color: '#4f9fd5' };
    const row = startedRow('n1', asked, { profile, projectPath: 'C:\\src\\p1' }, 5);
    expect(row).toMatchObject({
      session: {
        id: 'n1',
        profileId: 'a1',
        projectId: 'p1',
        worktreeId: 'w1',
        title: 'fix the build',
        status: { state: 'starting' },
        createdAt: 5,
        archived: false,
      },
      projectPath: 'C:\\src\\p1',
      profileLabel: 'Work',
      lastEventAt: 5,
      openInteractions: 0,
      bypass: true,
    });
    expect(titleFrom(`${'a'.repeat(81)}\nb`)).toBe(`${'a'.repeat(80)}…`);
    expect(titleFrom('   ')).toBe('');
    // A hand-off goes on under its source's name, whatever its summary says first.
    const handOff = { ...asked, handoffFrom: 's0', bypass: false };
    const named = startedRow('n2', handOff, { profile, projectPath: '', sourceTitle: 'Clamp resize' });
    expect([named.session.title, named.session.parentSessionId, named.bypass]).toEqual([
      'Clamp resize',
      's0',
      false,
    ]);
  });

  it('a refused start keeps the text and the files, and says why', async () => {
    const { store } = starting(
      vi.fn(async () => ({
        status: 'error' as const,
        error: { kind: 'refused' as const, code: 'profileBusy', message: 'busy' },
      })),
    );
    const home = store.home;
    home.editDraft('Add a Usage pane');
    home.addAttachments([file]);
    expect(await home.startDraft('p1', 'a1', 'default')).toBeNull();
    expect(home.startError?.code).toBe('profileBusy');
    expect(home.draft).toBe('Add a Usage pane');
    expect(home.attachments).toEqual([file]);
  });

  it('the worktree picked starts the chat in it, and the pick ends with its project', () => {
    const { store } = setup();
    const home = store.home;
    home.pickWorktree('p1', 'w1');
    expect(home.worktreeFor('p1')).toBe('w1');
    expect(home.draftRequest('p1', 'a1', 'default').worktreeId).toBe('w1');
    expect(home.draftRequest('p2', 'a1', 'default').worktreeId).toBeNull();
    home.inProject('p2');
    expect(home.worktreeFor('p1')).toBeNull();
    home.pickWorktree('p2', 'w2');
    home.draftRequest('p2', 'a1', 'default').onStarted?.('s9');
    expect(home.worktreePick).toBeNull();
  });

  it('starts with the model and effort the last chat picked, unless this draft picked its own', () => {
    const { store } = setup();
    const home = store.home;
    home.useDefaults({ model: 'opus', effort: 'high', ultracode: false });
    expect(home.options).toMatchObject({ model: 'opus', effort: 'high' });
    home.pickEffort('low', false);
    home.useDefaults({ model: 'sonnet', effort: 'max', ultracode: true });
    expect(home.options).toMatchObject({ model: 'opus', effort: 'low', ultracode: false });
  });

  it('applies the defaults once per draft: a dropped model stays dropped when a setting changes', () => {
    const { store } = setup();
    const home = store.home;
    home.useDefaults({ model: 'fable', effort: null, ultracode: false });
    home.dropModel('Work', 'Fable 5.2');
    expect(home.options.model).toBeNull();
    // Another setting was saved (the theme): the defaults are read again, and change nothing.
    home.useDefaults({ model: 'fable', effort: null, ultracode: false });
    expect(home.options.model).toBeNull();
    expect(home.modelDropped).toEqual({ account: 'Work', model: 'Fable 5.2' });
    // The chat started: the next draft starts from the remembered ones again.
    home.draftRequest('p1', 'a1', 'default').onStarted?.('s9');
    home.useDefaults({ model: 'fable', effort: 'high', ultracode: false });
    expect(home.options).toMatchObject({ model: 'fable', effort: 'high' });
  });
});
