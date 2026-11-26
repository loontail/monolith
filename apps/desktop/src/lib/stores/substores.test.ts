import { describe, expect, it, vi } from 'vitest';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { InteractionRequest, Result, SessionEvent } from '$lib/runtime/types';
import { ActivityStore } from './activity.svelte';
import { CardsStore } from './cards.svelte';
import { ExtensionsStore } from './extensions.svelte';
import { HomeStore } from './home.svelte';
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

describe('session sub-stores (W2-00b)', () => {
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

describe('the draft’s account (accounts-settings.md 2.14)', () => {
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
