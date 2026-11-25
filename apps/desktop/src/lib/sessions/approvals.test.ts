// Through the session store: the chat's plan document keeps every plan after its answer and
// after a reload, each by its card and its call (chat.md 2.18), and the chat's Folders follow the
// runtime's `foldersChanged` and the user's removal.
import { describe, expect, it, vi } from 'vitest';
import { recordOf } from '$lib/chat/records';
import { planFileName } from '$lib/components/chat/plan/save';
import { elicitationFormCard, mockRecord, questionCard } from '$lib/dev/mocks/cards';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { InteractionRequest, Result, SessionEvent } from '$lib/runtime/types';
import { SessionsStore } from '$lib/stores/sessions.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });

let seq = 0;
function ev(kind: string, payload: Record<string, Value> = {}, variant = false): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: 1_800_000_000_000 + seq * 1000,
    sessionId: 's1',
    turnId: null,
    itemId: null,
    kind: (variant ? { type: kind } : { type: 'other', value: kind }) as SessionEvent['kind'],
    payload,
    source: 'stream',
    raw: null,
  };
}

const PLAN = '# Plan: split the parser\n\n1. Move the lexer\n2. Keep the old parser behind a flag';
const planCard: InteractionRequest = {
  id: 'r-plan',
  sessionId: 's1',
  itemId: null,
  kind: { type: 'planApproval' },
  title: 'ExitPlanMode',
  payload: { toolName: 'ExitPlanMode', toolInput: { plan: PLAN }, toolUseId: 'plan1', route: 'canUseTool' },
  options: [
    { id: 'approve', label: 'Approve', kind: 'allowOnce', scope: null, detail: null, scopes: [] },
    { id: 'keep-planning', label: 'Keep planning', kind: 'deny', scope: null, detail: null, scopes: [] },
  ],
  form: null,
  expiresAt: null,
};

function runtime(stored: SessionEvent[]) {
  const handlers = new Map<string, EventsHandler>();
  const answer = vi.fn(async (): Promise<Result<null>> => ok(null));
  const removeFolder = vi.fn(async (_id: string, folder: string): Promise<Result<string[]>> =>
    ok(['C:\\a', 'C:\\b'].filter((d) => d !== folder)),
  );
  const rt: Runtime = {
    ...notConnected,
    available: true,
    sessions: {
      ...notConnected.sessions,
      removeFolder,
      attachEvents: vi.fn(async (id, _after, onEvents) => {
        handlers.set(id, onEvents);
        // The stored events replay first (a reload attaches again from 0).
        onEvents(stored.filter((e) => e.sessionId === id));
        return ok(true);
      }),
    },
    interactions: { open: vi.fn(async () => ok([])), answer },
  };
  const emit = (id: string, batch: SessionEvent[]) => handlers.get(id)?.(batch);
  return { rt, emit, answer, removeFolder };
}

const hooks = () => ({
  reloadSessions: vi.fn(async () => {}),
  patchSession: vi.fn(),
  projectOf: vi.fn(() => 'p1'),
});

describe('the plan document (chat.md 2.18)', () => {
  const events = [
    ev(
      'toolCallStarted',
      { toolUseId: 'plan1', name: 'ExitPlanMode', kind: 'plan', input: { plan: PLAN } },
      true,
    ),
    ev('interactionOpened', { request: planCard as unknown as Value }, true),
  ];

  it('shows the latest plan after the approval and after a reload', async () => {
    const { rt, emit } = runtime(events);
    const store = new SessionsStore(
      () => rt,
      hooks(),
      (run) => run(),
    );
    await store.open('s1');
    const live = store.get('s1');
    expect(live?.timeline.plan).toMatchObject({ text: PLAN, toolUseId: 'plan1', requestId: 'r-plan' });

    // The user approves; the plan stays.
    const answered = [
      ev('interactionAnswered', { requestId: 'r-plan', optionId: 'approve' }, true),
      ev(
        'toolCallFinished',
        { toolUseId: 'plan1', result: { text: 'User has approved your plan.', truncated: false, bytes: 28 } },
        true,
      ),
    ];
    emit('s1', answered);
    expect(live?.timeline.plan?.text).toBe(PLAN);

    // A reload: a new store replays the stored events.
    const again = runtime([...events, ...answered]);
    const reloaded = new SessionsStore(
      () => again.rt,
      hooks(),
      (run) => run(),
    );
    await reloaded.open('s1');
    expect(reloaded.get('s1')?.timeline.plan?.text).toBe(PLAN);
    expect(reloaded.card('r-plan')?.status).toBe('answered');
  });

  it('keeps every version, the newest last, each by its card and its call', async () => {
    const NEXT = '# Plan: split the parser in two steps\n\n1. Move the lexer first';
    const next: InteractionRequest = {
      ...planCard,
      id: 'r-plan-2',
      payload: {
        ...(planCard.payload as Record<string, Value>),
        toolInput: { plan: NEXT },
        toolUseId: 'plan2',
      },
    };
    const { rt, emit } = runtime(events);
    const store = new SessionsStore(
      () => rt,
      hooks(),
      (run) => run(),
    );
    await store.open('s1');
    emit('s1', [
      ev('interactionAnswered', { requestId: 'r-plan', optionId: 'keep-planning' }, true),
      ev(
        'toolCallStarted',
        { toolUseId: 'plan2', name: 'ExitPlanMode', kind: 'plan', input: { plan: NEXT } },
        true,
      ),
      ev('interactionOpened', { request: next as unknown as Value }, true),
    ]);
    const timeline = store.get('s1')?.timeline;
    expect(timeline?.plans.map((p) => [p.toolUseId, p.requestId])).toEqual([
      ['plan1', 'r-plan'],
      ['plan2', 'r-plan-2'],
    ]);
    expect(timeline?.plan?.text).toBe(NEXT);
    // A record opens its own version.
    expect(timeline?.planOf('r-plan')?.text).toBe(PLAN);
    expect(timeline?.planOf('plan2')?.text).toBe(NEXT);
    expect(timeline?.planOf('nothing')).toBeNull();
  });

  it('saves under a name from its first heading', () => {
    expect(planFileName(PLAN)).toBe('split-the-parser.md');
    expect(planFileName('')).toBe('plan.md');
  });
});

describe('what was answered (chat.md 2.19, 6.1)', () => {
  it('stands in the transcript after a restart, the user’s own words as typed', async () => {
    const question = questionCard('s1', 1);
    const answer = {
      optionId: 'submit',
      formValues: { q0: 'Canvas 2D', q1: ['vitest'] },
      message: null,
      destination: null,
      interrupt: false,
    };
    const stored = [
      ev('interactionOpened', { request: question as unknown as Value }, true),
      ev(
        'interactionAnswered',
        { requestId: question.id, optionId: 'submit', record: mockRecord(question, answer) },
        true,
      ),
    ];
    // A new store reads the stored events, as after a restart.
    const { rt } = runtime(stored);
    const store = new SessionsStore(
      () => rt,
      hooks(),
      (run) => run(),
    );
    await store.open('s1');
    const entry = store.card(question.id);
    if (!entry) throw new Error('no card');
    expect(recordOf(entry)).toEqual({
      kind: 'question',
      rows: [
        { question: 'Which renderer should the terminal use by default?', answer: 'Canvas 2D' },
        { question: 'Which checks should run before each commit?', answer: 'vitest' },
      ],
    });
    // A card answered before records were kept still says it was answered.
    const old = runtime([
      ev('interactionOpened', { request: question as unknown as Value }, true),
      ev('interactionAnswered', { requestId: question.id, optionId: 'submit' }, true),
    ]);
    const before = new SessionsStore(
      () => old.rt,
      hooks(),
      (run) => run(),
    );
    await before.open('s1');
    const plain = before.card(question.id);
    expect(plain && recordOf(plain)).toMatchObject({ kind: 'answered' });
  });

  it('never holds what was typed into a server’s form', () => {
    const form = elicitationFormCard('s1', 1);
    const record = mockRecord(form, {
      optionId: 'accept',
      formValues: { title: 's3cret title', severity: 'high' },
      message: null,
      destination: null,
      interrupt: false,
    });
    expect(record).toEqual({ kind: 'elicitation', outcome: 'accepted', server: form.title });
    expect(JSON.stringify(record)).not.toContain('s3cret');
  });
});

describe('the chat’s Folders (B10)', () => {
  it('follow foldersChanged and the user’s removal', async () => {
    const { rt, emit, removeFolder } = runtime([]);
    const store = new SessionsStore(
      () => rt,
      hooks(),
      (run) => run(),
    );
    await store.open('s1');
    const live = store.get('s1');
    emit('s1', [ev('foldersChanged', { folders: ['C:\\a', 'C:\\b'] })]);
    expect(live?.options.addDirs).toEqual(['C:\\a', 'C:\\b']);
    expect(await store.removeFolder('s1', 'C:\\a')).toBe(true);
    expect(removeFolder).toHaveBeenCalledWith('s1', 'C:\\a');
    expect(live?.options.addDirs).toEqual(['C:\\b']);
  });
});
