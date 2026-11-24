// W2-13: lost work (bugs-chatui.md CU-08, inverted). Text typed into a card survives a chat
// switch and a scroll-out.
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
    ok({ queued: false, held: false, reason: null }),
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
    typed.message = 'Keep the old parser behind a flag.';
    // The user opens another chat (its own events), then comes back: the card mounts again.
    await store.open('s2');
    emit('s2', [ev('userPrompt', { text: 'elsewhere' }, { sessionId: 's2' })]);
    const again = store.cards.draft(plan, () => ({}));
    // Was: an empty textarea (component state lost on unmount).
    expect(again.message).toBe('Keep the old parser behind a flag.');
    expect(again).toBe(typed);

    // A failed answer keeps it for another try; a sent one drops it.
    answer.mockResolvedValueOnce(refused('notRunning'));
    const choice = { optionId: 'keep', formValues: null, message: again.message, destination: null };
    expect(await store.answer('r-plan', choice)).toBe(false);
    expect(store.cards.draft(plan, () => ({})).message).toBe('Keep the old parser behind a flag.');
    expect(await store.answer('r-plan', choice)).toBe(true);
    expect(answer).toHaveBeenLastCalledWith('r-plan', choice);
    expect(store.get('s1')?.parts.cards.drafts.has('r-plan')).toBe(false);
  });

  it('keep form values and the open reason box too, per card', async () => {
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
    first.reasonOpen = true;
    first.values.q0 = 'B';
    const back = store.cards.draft(other, () => ({ q0: 'A' }));
    expect(back).toMatchObject({ reasonOpen: true, values: { q0: 'B' } });
    expect(store.cards.draft(plan, () => ({}))).toMatchObject({ message: '', reasonOpen: false });
  });
});
