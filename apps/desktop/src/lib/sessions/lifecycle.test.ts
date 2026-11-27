// W2-03: the replay that a live pipeline may overtake (BT-03, CU-03 both variants), the
// answer whose process ended (BT-16), the profile cap's "Stop idle chats" (BT-10, click
// part) and the refusals of the session lifecycle (profileBusy, chatIdentityChanged).
import { describe, expect, it, vi } from 'vitest';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import {
  DEFAULT_OPTIONS,
  type ChatSendResult,
  type CommandError,
  type InteractionRequest,
  type Result,
  type SessionEvent,
} from '$lib/runtime/types';
import { refusalOf } from '$lib/sessions/state';
import { SessionsStore, type LiveSession } from '$lib/stores/sessions.svelte';
import { TextItem } from '$lib/chat/timeline.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const refused = (code: string, message = code): Result<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message },
});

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
/** A transient frame (live only, `seq` 0). */
const live = (kind: string, payload: Record<string, Value>): SessionEvent => ({
  ...ev(kind, payload),
  seq: 0,
});
const marker = (running: boolean) => live('replayDone', { lastSeq: 0, running, options: null });
const delta = (text: string, messageId = 'm2') =>
  live('agentTextDelta', { messageId, blockIndex: 0, delta: text });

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

/** A chat with a finished first answer and a second turn that streams now. */
function history(): SessionEvent[] {
  return [
    ev('processStarted', {}),
    ev('userPrompt', { text: 'first', attachments: [], queued: false }, { itemId: 'u1' }),
    ev('agentText', { messageId: 'm1', blockIndex: 0, text: 'The first answer.' }),
    ev('turnCompleted', { durationMs: 10, usage: {} }),
    ev('userPrompt', { text: 'second', attachments: [], queued: false }, { itemId: 'u2' }),
  ];
}

function runtime(
  attach: (onEvents: EventsHandler) => Promise<Result<boolean>>,
  over: Partial<Runtime['sessions']> = {},
) {
  let handler: EventsHandler = () => {};
  const answer = vi.fn(async (): Promise<Result<null>> => ok(null));
  const send = vi.fn(async (): Promise<Result<ChatSendResult>> =>
    ok({ queued: false, held: false, reason: null, itemId: null }),
  );
  const stopIdle = vi.fn(async (_p: string, ids: string[]) => ok({ stopped: ids, skipped: [] }));
  const start = vi.fn(async (_p, _a, _o, onEvents: EventsHandler) => {
    handler = onEvents;
    return ok({ sessionId: 's9', setup: null });
  });
  const rt: Runtime = {
    ...notConnected,
    available: true,
    replayMarker: true,
    sessions: {
      ...notConnected.sessions,
      attachEvents: vi.fn(async (_id, _after, onEvents) => {
        handler = onEvents;
        return attach(onEvents);
      }),
      send,
      start,
      stopIdle,
      idleChats: vi.fn(async () => ok([{ sessionId: 's2', title: 'idle one' }])),
      ...over,
    },
    interactions: { open: vi.fn(async () => ok([])), answer },
  };
  return { rt, emit: (batch: SessionEvent[]) => handler(batch), answer, send, stopIdle, start };
}

const hooks = () => ({
  reloadSessions: vi.fn(async () => {}),
  patchSession: vi.fn(),
  projectOf: vi.fn(() => 'p1'),
  profileOf: vi.fn(() => 'a1'),
});
const noFrames = (run: () => void) => void run;
const settle = () => new Promise((r) => setTimeout(r, 0));
const ALLOW = {
  optionId: 'allow-once',
  formValues: null,
  message: null,
  destination: null,
  interrupt: false,
};
/** The chat of the tests (it exists once the store opened it). */
function chat(store: SessionsStore): LiveSession {
  const session = store.get('s1');
  if (!session) throw new Error('the chat is not open');
  return session;
}
const kinds = (store: SessionsStore) => chat(store).timeline.items.map((i) => i.kind);

describe('a replay the live pipeline overtakes (BT-03, CU-03)', () => {
  it('keeps the whole history when a newer stored event came first (seen-seq set)', async () => {
    const h = history();
    const { rt } = runtime(async (on) => {
      on([h[4] as SessionEvent]);
      on(h);
      on([marker(true)]);
      return ok(true);
    });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    // Appendix test C inverted: the history is there, each event once.
    expect(kinds(store).filter((k) => k === 'user')).toHaveLength(2);
    expect(kinds(store)).toContain('text');
    expect(chat(store).lastSeq).toBe((h[4] as SessionEvent).seq);
  });

  it('applies an event the replay and the pipeline both deliver once', async () => {
    const h = history();
    const { rt, emit } = runtime(async (on) => {
      on(h);
      on([marker(true)]);
      return ok(true);
    });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    emit([h[4] as SessionEvent, h[3] as SessionEvent]);
    expect(kinds(store)).toEqual(['user', 'text', 'turn', 'user']);
  });

  it('puts deltas that came before the replay end below the history', async () => {
    const h = history();
    const { rt, emit } = runtime(async (on) => {
      on([delta('Hel'), delta('lo')]);
      on(h);
      on([marker(true)]);
      return ok(true);
    });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    const items = chat(store).timeline.items;
    expect(items.map((i) => i.kind)).toEqual(['user', 'text', 'turn', 'user', 'text']);
    const streaming = items.at(-1) as TextItem;
    chat(store).timeline.flush();
    expect(streaming.text).toBe('Hello');
    expect(streaming.streaming).toBe(true);
    // Later deltas keep going into the same block.
    emit([delta(' world')]);
    chat(store).timeline.flush();
    expect(streaming.text).toBe('Hello world');
  });

  it('drops early deltas of a block the replay already holds in full', async () => {
    const h = history();
    const { rt } = runtime(async (on) => {
      on([delta('The first', 'm1')]);
      on(h);
      on([marker(false)]);
      return ok(false);
    });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    const items = chat(store).timeline.items;
    expect(items.map((i) => i.kind)).toEqual(['user', 'text', 'turn', 'user']);
    expect((items[1] as TextItem).text).toBe('The first answer.');
  });
});

describe('an answer the chat can no longer take (BT-16)', () => {
  async function openCard(answer: () => Promise<Result<null>>) {
    const { rt, emit } = runtime(async (on) => {
      on([ev('interactionOpened', { request: card as unknown as Value })]);
      on([marker(true)]);
      return ok(true);
    }, {});
    rt.interactions.answer = vi.fn(answer);
    rt.interactions.open = vi.fn(async () => ok([card]));
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    await settle();
    return { store, emit };
  }
  const closed = (reason: string) => ev('interactionClosed', { requestId: 'r1', reason });

  it('reads "the session ended" when the close event follows the refused answer', async () => {
    const { store, emit } = await openCard(async () => refused('notOpen'));
    expect(await store.answer('r1', ALLOW)).toBe(false);
    expect(store.card('r1')?.status).toBe('closed');
    expect(store.card('r1')?.error).toBeNull();
    emit([closed('sessionEnded')]);
    expect(store.card('r1')?.status).toBe('sessionEnded');
    expect(store.inbox).toEqual([]);
  });

  it('keeps the status an event set while the answer was under way', async () => {
    let finish: (r: Result<null>) => void = () => {};
    const { store, emit } = await openCard(() => new Promise((r) => (finish = r)));
    const pending = store.answer('r1', ALLOW);
    emit([closed('sessionEnded')]);
    finish(refused('notOpen'));
    expect(await pending).toBe(false);
    expect(store.card('r1')?.status).toBe('sessionEnded');
  });

  it('a process exit settles the placeholder too, and other errors leave the card open', async () => {
    const { store, emit } = await openCard(async () => refused('notOpen'));
    await store.answer('r1', ALLOW);
    emit([ev('processExited', { exitCode: 0, stopRequested: false, idleExit: false })]);
    expect(store.card('r1')?.status).toBe('sessionEnded');

    const other = await openCard(async () => refused('runtimeFilesChanged'));
    await other.store.answer('r1', ALLOW);
    expect(other.store.card('r1')?.status).toBe('open');
    expect(other.store.card('r1')?.error?.code).toBe('runtimeFilesChanged');
  });
});

describe('"Stop idle chats of <account>" (BT-10, the click part)', () => {
  it('stops the checked chats, then sends once, on the same click', async () => {
    const { rt, send, stopIdle } = runtime(async (on) => {
      on([marker(false)]);
      return ok(false);
    });
    send.mockResolvedValueOnce(refused('profileCap'));
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    store.editDraft('s1', 'go on');
    expect(await store.send('s1')).toBe(false);
    const session = chat(store);
    expect(session.refusal?.code).toBe('profileCap');
    expect(session.draft).toBe('go on');
    // Nothing happens without the click.
    await settle();
    expect(stopIdle).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);

    expect(await store.stopIdleAndSend('s1', 'a1', ['s2', 's3'])).toBe(true);
    expect(stopIdle).toHaveBeenCalledTimes(1);
    expect(stopIdle).toHaveBeenCalledWith('a1', ['s2', 's3']);
    expect(send).toHaveBeenCalledTimes(2);
    expect(session.refusal).toBeNull();
  });

  it('retries once: a second refusal is shown, not retried', async () => {
    const { rt, send, stopIdle } = runtime(async (on) => {
      on([marker(false)]);
      return ok(false);
    });
    send.mockResolvedValue(refused('profileBusy'));
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    store.editDraft('s1', 'go on');
    await store.send('s1');
    expect(await store.stopIdleAndSend('s1', 'a1', ['s2'])).toBe(false);
    expect(stopIdle).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(chat(store).refusal?.code).toBe('profileBusy');
    expect(await store.stopIdleAndSend('s1', 'a1', [])).toBe(false);
    expect(stopIdle).toHaveBeenCalledTimes(1);
  });

  it('a refused home start runs once more after the stop', async () => {
    const { rt, start, stopIdle } = runtime(async () => ok(true));
    start.mockResolvedValueOnce(refused('profileCap'));
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    const request = {
      projectId: 'p1',
      profileId: 'a1',
      options: DEFAULT_OPTIONS,
      text: 'fix it',
      attachments: [],
    };
    expect(await store.start(request)).toBeNull();
    expect(store.startError?.code).toBe('profileCap');
    expect(store.home.refused?.profileId).toBe('a1');
    expect(await store.stopIdleAndStart(['s2'])).toBe('s9');
    expect(stopIdle).toHaveBeenCalledWith('a1', ['s2']);
    expect(start).toHaveBeenCalledTimes(2);
    expect(store.startError).toBeNull();
  });
});

describe('lifecycle refusals', () => {
  const error = (code: string): CommandError => ({ kind: 'refused', code, message: code });
  it('name their kind and offer no account action (chat.md 2.7)', () => {
    expect(refusalOf(error('profileCap')).kind).toBe('cap');
    expect(refusalOf(error('profileBusy')).kind).toBe('profileBusy');
    expect(refusalOf(error('conversationOpen')).kind).toBe('busy');
    expect(refusalOf(error('chatIdentityChanged')).kind).toBe('chatIdentity');
    // The cap stops idle chats of the same account; the others try again or offer nothing.
    expect(refusalOf(error('profileCap')).action).toBe('stopIdle');
    expect(refusalOf(error('profileBusy')).action).toBe('retry');
    expect(refusalOf(error('chatIdentityChanged')).action).toBeNull();
  });
});
