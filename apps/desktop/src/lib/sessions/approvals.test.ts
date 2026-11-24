// W2-06 through the session store: the Plan tab keeps the latest plan after the approval and
// after a reload, the chat's Folders follow the runtime's `foldersChanged` and the user's
// removal, and "Deny and stop" sends `interrupt: true` from the click.
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import PlanTab from '$lib/components/chat/panel/PlanTab.svelte';
import { PANEL_TAB_SHOWN, shownTabs } from '$lib/components/chat/panel/tabs';
import { planFileName } from '$lib/components/chat/panel/plan';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { InteractionRequest, Result, SessionEvent } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { SessionsStore } from '$lib/stores/sessions.svelte';
import { PANEL_TABS } from '$lib/stores/ui.svelte';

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

describe('the Plan tab (brief 8.1)', () => {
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
    expect(shownTabs(PANEL_TABS, live).map((t) => t.id)).toContain('plan');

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

  it('renders the plan with Copy and Export as Markdown, and hides while there is none', async () => {
    const { rt } = runtime(events);
    const store = new SessionsStore(
      () => rt,
      hooks(),
      (run) => run(),
    );
    await store.open('s1');
    const out = render(SlotHarness, {
      props: { component: PlanTab, props: { session: store.get('s1'), cwd: null } },
    }).body;
    expect(out).toContain('data-plan-tab');
    expect(out).toContain('Move the lexer');
    expect(out).toContain('Copy');
    expect(out).toContain('Export as Markdown');
    expect(PANEL_TAB_SHOWN.plan?.(undefined)).toBe(false);
    expect(planFileName(PLAN)).toBe('split-the-parser.md');
    expect(planFileName('')).toBe('plan.md');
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
    expect(shownTabs(PANEL_TABS, live).map((t) => t.id)).not.toContain('folders');
    emit('s1', [ev('foldersChanged', { folders: ['C:\\a', 'C:\\b'] })]);
    expect(live?.options.addDirs).toEqual(['C:\\a', 'C:\\b']);
    expect(shownTabs(PANEL_TABS, live).map((t) => t.id)).toContain('folders');
    expect(await store.removeFolder('s1', 'C:\\a')).toBe(true);
    expect(removeFolder).toHaveBeenCalledWith('s1', 'C:\\a');
    expect(live?.options.addDirs).toEqual(['C:\\b']);
  });
});

describe('Deny and stop', () => {
  it('sends interrupt: true with the deny, only from the answer call', async () => {
    const card: InteractionRequest = {
      ...planCard,
      id: 'r-bash',
      kind: { type: 'permission' },
      title: 'Bash',
      payload: { toolName: 'Bash', toolInput: { command: 'ls' }, route: 'canUseTool' },
      options: [
        { id: 'allow-once', label: 'Allow once', kind: 'allowOnce', scope: null, detail: null, scopes: [] },
        { id: 'deny', label: 'Deny', kind: 'deny', scope: null, detail: null, scopes: [] },
      ],
    };
    const { rt, emit, answer } = runtime([]);
    const store = new SessionsStore(
      () => rt,
      hooks(),
      (run) => run(),
    );
    await store.open('s1');
    emit('s1', [ev('interactionOpened', { request: card as unknown as Value }, true)]);
    expect(answer).not.toHaveBeenCalled();
    const stop = { optionId: 'deny', formValues: null, message: null, destination: null, interrupt: true };
    expect(await store.answer('r-bash', stop)).toBe(true);
    expect(answer).toHaveBeenCalledWith('r-bash', stop);
  });
});
