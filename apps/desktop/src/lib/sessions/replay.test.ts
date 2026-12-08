// Wave 1: the replay marker (CU-04, CU-15), the sidebar order (CU-07), the effort settings
// and the model catalog in the sessions store.
import { describe, expect, it, vi } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionListItem } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { InteractionRequest, ModelInfo, Result, SessionEvent } from '$lib/runtime/types';
import { AppStore } from '$lib/stores/app.svelte';
import { ANSWER_WAIT_MS } from '$lib/stores/cards.svelte';
import { SessionsStore } from '$lib/stores/sessions.svelte';
import { chatsByProject } from '$lib/chats';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });

let seq = 0;
function ev(
  kind: string,
  payload: Record<string, Value> = {},
  extra: Partial<SessionEvent> = {},
): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: 1_000 + seq,
    sessionId: 's1',
    turnId: null,
    itemId: null,
    kind: { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
    ...extra,
  };
}

const card: InteractionRequest = {
  id: 'r1',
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
};

const model = (value: string): ModelInfo => ({
  value,
  resolvedModel: null,
  displayName: value,
  description: null,
  supportsEffort: true,
  supportedEffortLevels: ['low', 'high'],
  supportsAdaptiveThinking: false,
  supportsFastMode: false,
  supportsAutoMode: false,
});

function runtime(
  attach: (onEvents: EventsHandler) => Promise<Result<boolean>>,
  open: InteractionRequest[] = [],
) {
  let handler: EventsHandler = () => {};
  const applySettings = vi.fn(async () =>
    ok({
      applied: 'now' as const,
      effective: { effort: 'high' as const, ultracode: true },
      options: null,
    }),
  );
  const rt: Runtime = {
    ...notConnected,
    available: true,
    replayMarker: true,
    profiles: {
      ...notConnected.profiles,
      models: vi.fn(async () => ok([model('fable')])),
      checkModels: vi.fn(async () => ok([model('opus'), model('haiku')])),
    },
    sessions: {
      ...notConnected.sessions,
      attachEvents: vi.fn(async (_id, _after, onEvents) => {
        handler = onEvents;
        return attach(onEvents);
      }),
      applySettings,
    },
    interactions: { open: vi.fn(async () => ok(open)), answer: vi.fn(async () => ok(null)) },
  };
  return { rt, emit: (batch: SessionEvent[]) => handler(batch), applySettings };
}

const marker = (running: boolean, options: Value = null) =>
  ev('replayDone', { lastSeq: 0, running, options }, { seq: 0, source: 'app' });

/** A killed run: it was working, with a card open, and never recorded its end. */
const deadRun = () => [
  ev('processStarted', {}),
  ev('vendorSessionStarted', { model: 'claude-opus-5-5', tools: ['Read'] }),
  ev('statusChanged', { state: 'working' }),
  ev('userPrompt', { text: 'go' }),
  ev('toolCallStarted', { toolUseId: 't1', name: 'Bash', kind: 'bash', input: {} }),
  ev('interactionOpened', { request: card as unknown as Value }),
  ev('statusChanged', { state: 'needsYou' }),
];

const hooks = () => ({
  reloadSessions: vi.fn(async () => {}),
  patchSession: vi.fn(),
  projectOf: vi.fn(() => 'p1'),
  profileOf: vi.fn(() => 'a1'),
});
const noFrames = (run: () => void) => void run;
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('the replay marker (CU-04)', () => {
  it('applies the replay only at replayDone, even when the replay arrives after the call', async () => {
    let deliver: () => void = () => {};
    const { rt } = runtime(async (onEvents) => {
      // Large batches reach the view after the command returned (Tauri channel fetch).
      deliver = () => {
        onEvents(deadRun());
        onEvents([marker(false, { model: 'opus', permissionMode: 'plan', effort: 'high', ultracode: true })]);
      };
      return ok(false);
    });
    const h = hooks();
    const store = new SessionsStore(() => rt, h, noFrames);
    await store.open('s1');
    deliver();
    await settle();
    const live = store.get('s1');
    expect(live?.running).toBe(false);
    expect(live?.working).toBe(false);
    expect(live?.state).toBe('exited');
    // The dead run's card is not answerable, and nothing counts it.
    expect(store.inbox).toEqual([]);
    expect(live?.cards.map((c) => c.status)).toEqual(['sessionEnded']);
    expect(h.patchSession).toHaveBeenLastCalledWith('s1', { openInteractions: 0 });
    // Nothing the replay showed runs on.
    expect(live?.timeline.turnOpen).toBe(false);
    // The stored options are the chips' values (CU-15).
    expect(live?.options).toEqual({ model: 'opus', permissionMode: 'plan', effort: 'high', ultracode: true });
  });

  it('never moves or re-colours the sidebar row while replaying (CU-07)', async () => {
    const { rt } = runtime(async (onEvents) => {
      onEvents(deadRun());
      onEvents([marker(true)]);
      return ok(true);
    });
    const h = hooks();
    const store = new SessionsStore(() => rt, h, noFrames);
    await store.open('s1');
    // Only the marker's own facts reach the sidebar: the card count, nothing replayed.
    for (const call of h.patchSession.mock.calls) expect(call[1]).not.toHaveProperty('status');
    expect(store.get('s1')?.running).toBe(true);
  });

  it('keeps cards the runtime says are still open', async () => {
    const { rt } = runtime(
      async (onEvents) => {
        onEvents(deadRun());
        onEvents([marker(true)]);
        return ok(true);
      },
      [card],
    );
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    await settle();
    expect(store.inbox.map((c) => c.request.id)).toEqual(['r1']);
  });

  it('never closes a card that waits to open it again: its chat knows its card in one step', async () => {
    const { rt } = runtime(async (onEvents) => {
      onEvents(deadRun());
      onEvents([marker(true)]);
      return ok(true);
    });
    let answer: (open: InteractionRequest[]) => void = () => {};
    rt.interactions.open = vi.fn(
      () => new Promise<Result<InteractionRequest[]>>((done) => (answer = (open) => done(ok(open)))),
    );
    const h = hooks();
    const store = new SessionsStore(() => rt, h, noFrames);
    await store.open('s1');
    const live = store.get('s1');
    // The replay ended; the runtime has not said yet which cards are open.
    expect([live?.loaded, live?.cardsKnown, live?.cards[0]?.status]).toEqual([true, false, 'open']);
    answer([card]);
    await settle();
    expect([live?.cardsKnown, live?.cards[0]?.status]).toEqual([true, 'open']);
    // Its count was never taken down on the way.
    const counts = h.patchSession.mock.calls.flatMap(([, patch]) =>
      'openInteractions' in patch ? [patch.openInteractions] : [],
    );
    expect(counts).toEqual([1]);
  });

  it('tells the cards the runtime said are open from those only the replay rebuilt', async () => {
    const { rt, emit } = runtime(async (onEvents) => {
      onEvents(deadRun());
      onEvents([marker(true)]);
      return ok(true);
    });
    let answer: (open: InteractionRequest[]) => void = () => {};
    rt.interactions.open = vi
      .fn<Runtime['interactions']['open']>()
      // The window's read of every open card, at its start.
      .mockResolvedValueOnce(ok([{ ...card, id: 'r0' }]))
      .mockImplementation(
        () => new Promise<Result<InteractionRequest[]>>((done) => (answer = (open) => done(ok(open)))),
      );
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.refreshCards(null);
    await store.open('s1');
    const said = () => store.get('s1')?.cards.map((c) => [c.request.id, c.live === true]);
    // r1 only the replay rebuilt: the runtime has not said yet whether it is open.
    expect(said()).toEqual([
      ['r0', true],
      ['r1', false],
    ]);
    // A card the runtime opens as it comes.
    emit([ev('interactionOpened', { request: { ...card, id: 'r2' } as unknown as Value })]);
    answer([{ ...card, id: 'r0' }, card, { ...card, id: 'r2' }]);
    await settle();
    expect(said()).toEqual([
      ['r0', true],
      ['r1', true],
      ['r2', true],
    ]);
  });

  it('closes only the cards of the replay the runtime does not have, not one that opened since', async () => {
    const { rt, emit } = runtime(async (onEvents) => {
      onEvents(deadRun());
      onEvents([marker(true)]);
      return ok(true);
    });
    let answer: (open: InteractionRequest[]) => void = () => {};
    rt.interactions.open = vi.fn(
      () => new Promise<Result<InteractionRequest[]>>((done) => (answer = (open) => done(ok(open)))),
    );
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    // A live card came after the replay's end, before the runtime's answer.
    emit([ev('interactionOpened', { request: { ...card, id: 'r2' } as unknown as Value })]);
    answer([]);
    await settle();
    expect(store.get('s1')?.cards.map((c) => [c.request.id, c.status])).toEqual([
      ['r1', 'sessionEnded'],
      ['r2', 'open'],
    ]);
  });

  it('shows the chat with its cards as the replay left them when the runtime is slow to say', async () => {
    vi.useFakeTimers();
    try {
      const { rt } = runtime(async (onEvents) => {
        onEvents(deadRun());
        onEvents([marker(true)]);
        return ok(true);
      });
      let answer: (open: InteractionRequest[]) => void = () => {};
      rt.interactions.open = vi.fn(
        () => new Promise<Result<InteractionRequest[]>>((done) => (answer = (open) => done(ok(open)))),
      );
      const h = hooks();
      const store = new SessionsStore(() => rt, h, noFrames);
      await store.open('s1');
      const live = store.get('s1');
      await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS - 1);
      expect([live?.cardsKnown, live?.cards[0]?.status]).toEqual([false, 'open']);
      await vi.advanceTimersByTimeAsync(1);
      // Late: the chat shows, its card open as the replay left it, never closed on the way.
      expect([live?.cardsKnown, live?.cards[0]?.status]).toEqual([true, 'open']);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(live?.cards[0]?.status).toBe('open');
      answer([card]);
      await vi.advanceTimersByTimeAsync(0);
      expect(live?.cards[0]?.status).toBe('open');
      const counts = h.patchSession.mock.calls.flatMap(([, patch]) =>
        'openInteractions' in patch ? [patch.openInteractions] : [],
      );
      expect(counts).toEqual([1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('closes in place a card of the replay the runtime does not have, when its late answer comes', async () => {
    vi.useFakeTimers();
    try {
      const { rt } = runtime(async (onEvents) => {
        onEvents(deadRun());
        onEvents([marker(true)]);
        return ok(true);
      });
      let answer: (open: InteractionRequest[]) => void = () => {};
      rt.interactions.open = vi.fn(
        () => new Promise<Result<InteractionRequest[]>>((done) => (answer = (open) => done(ok(open)))),
      );
      const store = new SessionsStore(() => rt, hooks(), noFrames);
      await store.open('s1');
      const live = store.get('s1');
      await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS);
      expect([live?.cardsKnown, live?.cards[0]?.status]).toEqual([true, 'open']);
      answer([]);
      await vi.advanceTimersByTimeAsync(0);
      expect([live?.cardsKnown, live?.cards[0]?.status]).toEqual([true, 'sessionEnded']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the sidebar order (CU-07)', () => {
  const item = (id: string, lastEventAt: number): SessionListItem =>
    ({
      session: { id, projectId: 'p1', archived: false, status: { state: 'exited' }, createdAt: 0 },
      lastEventAt,
      openInteractions: 0,
    }) as unknown as SessionListItem;

  it('takes the event time and never moves a chat back or up for old events', () => {
    const app = new AppStore({} as never);
    app.sessions = [item('new', 5_000), item('old', 1_000)];
    // A replayed event of the older chat: older than its last activity, nothing moves.
    app.patchSession('old', { status: { state: 'working' }, ts: 900 });
    expect(
      chatsByProject(app.sessions)
        .get('p1')
        ?.map((c) => c.session.id),
    ).toEqual(['new', 'old']);
    // A count sync without a time does not move it either.
    app.patchSession('old', { openInteractions: 1 });
    expect(
      chatsByProject(app.sessions)
        .get('p1')
        ?.map((c) => c.session.id),
    ).toEqual(['new', 'old']);
    // A live event moves it up.
    app.patchSession('old', { status: { state: 'working' }, ts: 9_000 });
    expect(
      chatsByProject(app.sessions)
        .get('p1')
        ?.map((c) => c.session.id),
    ).toEqual(['old', 'new']);
  });
});

describe('effort settings and the model catalog', () => {
  it('sends effort and Ultracode together and keeps what the CLI applies', async () => {
    const { rt, applySettings } = runtime(async (onEvents) => {
      onEvents([marker(true)]);
      return ok(true);
    });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    await store.applySettings('s1', { effort: 'high', ultracode: true });
    expect(applySettings).toHaveBeenCalledWith('s1', { effort: 'high', ultracode: true });
    const live = store.get('s1');
    expect(live?.options).toMatchObject({ effort: 'high', ultracode: true });
    expect(live?.effective).toEqual({ effort: 'high', ultracode: true });
  });

  it('keeps nothing the CLI refused', async () => {
    const { rt } = runtime(async () => ok(true));
    rt.sessions.applySettings = vi.fn(async () => ({
      status: 'error' as const,
      error: { kind: 'refused' as const, code: 'settingsRefused', message: 'no' },
    }));
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.applySettings('s1', { effort: 'max', ultracode: false });
    expect(store.get('s1')?.options).toMatchObject({ effort: null, ultracode: null });
    expect(store.get('s1')?.actionError?.code).toBe('settingsRefused');
  });

  it('takes the catalog from modelsChanged and keeps it for the account', async () => {
    const { rt, emit } = runtime(async (onEvents) => {
      onEvents([marker(true)]);
      return ok(true);
    });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    emit([ev('modelsChanged', { models: [model('fable'), model('haiku')] as unknown as Value })]);
    expect(store.get('s1')?.models.map((m) => m.value)).toEqual(['fable', 'haiku']);
    expect(store.profileModels.get('a1')?.map((m) => m.value)).toEqual(['fable', 'haiku']);
    expect(store.catalog(undefined, 'a1').map((m) => m.value)).toEqual(['fable', 'haiku']);
    emit([ev('settingsReported', { effort: 'medium', ultracode: false })]);
    expect(store.get('s1')?.effective).toEqual({ effort: 'medium', ultracode: false });
  });

  it('reads an account catalog for the home composer (a read)', async () => {
    const { rt } = runtime(async () => ok(false));
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.loadProfileModels('a2');
    expect(store.profileModels.get('a2')?.map((m) => m.value)).toEqual(['fable']);
    expect(rt.profiles.models).toHaveBeenCalledWith('a2');
  });

  it('asks the account’s CLI for a catalog none of its chats told, on the user’s open of the menu', async () => {
    const { rt } = runtime(async () => ok(false));
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    const asked = store.checkProfileModels('a3');
    expect(store.options.catalogState('a3')).toBe('loading');
    // One at a time: a second open while it loads asks nothing more.
    await store.checkProfileModels('a3');
    await asked;
    expect(rt.profiles.checkModels).toHaveBeenCalledTimes(1);
    expect(store.profileModels.get('a3')?.map((m) => m.value)).toEqual(['opus', 'haiku']);
    expect(store.options.catalogState('a3')).toBeNull();
    // A refusal (signed out, the cap) is what the menu says, with Try again.
    rt.profiles.checkModels = vi.fn(async () => ({
      status: 'error' as const,
      error: { kind: 'refused' as const, code: 'notSignedIn', message: 'sign in first' },
    }));
    await store.checkProfileModels('a4');
    expect(store.options.catalogState('a4')).toMatchObject({ code: 'notSignedIn' });
    expect(store.profileModels.has('a4')).toBe(false);
  });
});
