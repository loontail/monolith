// W2-13: lost work (bugs-chatui.md CU-08 and CU-13, appendix test M, inverted). Text typed
// into a card survives a chat switch and a scroll-out; a retry through the trust gate sends
// the retried message and leaves the composer's draft alone, only on the user's click (C4).
import { describe, expect, it, vi } from 'vitest';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type {
  ChatSendResult,
  InteractionRequest,
  Result,
  SessionEvent,
  TrustStatus,
} from '$lib/runtime/types';
import { SessionsStore } from '$lib/stores/sessions.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const refused = (code: string): Result<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message: code },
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
    ts: seq * 1000,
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

const trust = (trusted: boolean): TrustStatus => ({
  trusted,
  fingerprint: 'fp-1',
  items: [],
  changed: true,
  gateUpdated: false,
  blocking: false,
  folder: 'C:\\src\\p1',
});

const plan: InteractionRequest = {
  id: 'r-plan',
  sessionId: 's1',
  itemId: null,
  kind: { type: 'planApproval' },
  title: 'Plan',
  payload: { toolName: 'ExitPlanMode', toolInput: { plan: '1. Split the parser' } },
  options: [
    { id: 'approve', label: 'Approve', kind: 'allowOnce', scope: null, detail: null, scopes: [] },
    { id: 'keep', label: 'Keep planning', kind: 'deny', scope: null, detail: null, scopes: [] },
  ],
  form: null,
  expiresAt: null,
};

function runtime() {
  const handlers = new Map<string, EventsHandler>();
  const send = vi.fn(async (): Promise<Result<ChatSendResult>> =>
    ok({ queued: false, held: false, reason: null, itemId: null }),
  );
  const answer = vi.fn(async (): Promise<Result<null>> => ok(null));
  const rt: Runtime = {
    ...notConnected,
    available: true,
    sessions: {
      ...notConnected.sessions,
      send,
      attachEvents: vi.fn(async (id, _after, onEvents) => {
        handlers.set(id, onEvents);
        return ok(true);
      }),
    },
    trust: {
      ...notConnected.trust,
      status: vi.fn(async () => ok(trust(false))),
      accept: vi.fn(async () => ok(trust(true))),
    },
    interactions: { open: vi.fn(async () => ok([])), answer },
  };
  const emit = (id: string, batch: SessionEvent[]) => handlers.get(id)?.(batch);
  return { rt, emit, send, answer };
}

const hooks = () => ({
  reloadSessions: vi.fn(async () => {}),
  patchSession: vi.fn(),
  projectOf: vi.fn(() => 'p1'),
});
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('card drafts (CU-08)', () => {
  it('keep what the user typed across a chat switch and a remount, until the answer', async () => {
    const { rt, emit, answer } = runtime();
    const store = new SessionsStore(
      () => rt,
      hooks(),
      (run) => run(),
    );
    await store.open('s1');
    emit('s1', [ev('interactionOpened', { request: plan as unknown as Value })]);

    // The card's first view creates the draft; the user types feedback for Keep planning.
    const typed = store.cards.draft(plan, () => ({}));
    typed.feedback = 'Keep the old parser behind a flag.';
    // The user opens another chat (its own events), then comes back: the card mounts again.
    await store.open('s2');
    emit('s2', [ev('userPrompt', { text: 'elsewhere' }, { sessionId: 's2' })]);
    const again = store.cards.draft(plan, () => ({}));
    // Was: an empty textarea (component state lost on unmount).
    expect(again.feedback).toBe('Keep the old parser behind a flag.');
    expect(again).toBe(typed);

    // A failed answer keeps it for another try; a sent one drops it.
    answer.mockResolvedValueOnce(refused('notRunning'));
    const choice = {
      optionId: 'keep',
      formValues: null,
      message: again.feedback,
      destination: null,
      interrupt: false,
    };
    expect(await store.answer('r-plan', choice)).toBe(false);
    expect(store.cards.draft(plan, () => ({})).feedback).toBe('Keep the old parser behind a flag.');
    expect(await store.answer('r-plan', choice)).toBe(true);
    expect(answer).toHaveBeenLastCalledWith('r-plan', choice);
    expect(store.get('s1')?.parts.cards.drafts.has('r-plan')).toBe(false);
  });

  it('keep form values, a reason, the question shown and its answers too, per card', async () => {
    const { rt, emit } = runtime();
    const store = new SessionsStore(
      () => rt,
      hooks(),
      (run) => run(),
    );
    await store.open('s1');
    const other = { ...plan, id: 'r-perm', kind: { type: 'permission' } } as InteractionRequest;
    emit('s1', [
      ev('interactionOpened', { request: plan as unknown as Value }),
      ev('interactionOpened', { request: other as unknown as Value }),
    ]);
    const first = store.cards.draft(other, () => ({ q0: 'A' }));
    first.reason = 'Only the unit tests';
    first.values.q0 = 'B';
    first.step = 1;
    first.own.q1 = { picked: [], own: 'Teal', ownOn: true };
    const back = store.cards.draft(other, () => ({ q0: 'A' }));
    expect(back).toMatchObject({
      reason: 'Only the unit tests',
      values: { q0: 'B' },
      step: 1,
      own: { q1: { own: 'Teal', ownOn: true } },
    });
    expect(store.cards.draft(plan, () => ({}))).toMatchObject({
      reason: '',
      feedback: '',
      step: 0,
      planMode: 'default',
    });
  });
});

describe('Retry through the trust gate (CU-13)', () => {
  it('sends the retried message on "Trust" and leaves the draft', async () => {
    const { rt, emit, send } = runtime();
    const store = new SessionsStore(
      () => rt,
      hooks(),
      (run) => run(),
    );
    await store.open('s1');
    emit('s1', [
      ev('userPrompt', { text: 'build it' }, { itemId: 'u1' }),
      ev('processExited', { exitCode: 1, stopRequested: false, error: 'panic: settings' }),
      ev('statusChanged', { state: 'error', reason: 'processExited' }),
    ]);
    store.editDraft('s1', 'an unrelated half-written note');
    // The folder's settings changed since the last trust: the resumed launch is refused.
    send.mockResolvedValueOnce(refused('trustRequired'));
    expect(await store.retry('s1')).toBe(false);
    await settle();
    expect(store.trust).toMatchObject({ projectId: 'p1', then: 'retry', status: { fingerprint: 'fp-1' } });
    expect(store.get('s1')?.draft).toBe('an unrelated half-written note');
    // Nothing more is sent until the user's click.
    expect(send).toHaveBeenCalledTimes(1);

    expect(await store.acceptTrust()).toBe(true);
    const sent = send.mock.calls.map((c) => (c as unknown as [string, { text: string }])[1].text);
    // Was: ['build it', 'an unrelated half-written note'].
    expect(sent).toEqual(['build it', 'build it']);
    expect(store.get('s1')?.draft).toBe('an unrelated half-written note');
    expect(store.get('s1')?.pending).toBeNull();
  });

  it('cancelling the gate sends nothing and keeps the draft; a plain send still resumes the draft', async () => {
    const { rt, emit, send } = runtime();
    const store = new SessionsStore(
      () => rt,
      hooks(),
      (run) => run(),
    );
    await store.open('s1');
    emit('s1', [ev('userPrompt', { text: 'build it' }, { itemId: 'u1' })]);
    store.editDraft('s1', 'note');
    send.mockResolvedValueOnce(refused('trustRequired'));
    await store.retry('s1');
    await settle();
    store.cancelTrust();
    expect(send).toHaveBeenCalledTimes(1);
    expect(store.get('s1')?.draft).toBe('note');

    send.mockResolvedValueOnce(refused('trustRequired'));
    expect(await store.send('s1')).toBe(false);
    await settle();
    expect(store.trust?.then).toBe('send');
    expect(store.get('s1')?.draft).toBe('note');
    await store.acceptTrust();
    expect((send.mock.calls.at(-1) as unknown as [string, { text: string }])[1].text).toBe('note');
    expect(store.get('s1')?.draft).toBe('');
  });
});
