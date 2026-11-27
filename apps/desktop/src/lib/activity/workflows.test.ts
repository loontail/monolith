// W3-01c: workflows, schedules and the checklist (docs/design/activity.md "Workflows,
// schedules and the checklist"). A Workflow call's plan comes from its input's literal
// `meta` only; its card is the card-variant registry's Workflow body (name, planned phases,
// the usage caution, the Ultracode note) with the runtime's own options, answered only on a
// click; a workflow run and a cron appear in the Agents panel and on their rows; "Cancel this
// schedule" asks Claude in the user's own message, on the click only; the checklist keeps the task
// tools' ids, and its line above the composer stays away while the setting Checklist is off.
import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import { cardHeadline, cardKind, cardVariant } from '$lib/cards/model';
import { chatEvent, todosOf, type ChatEvent } from '$lib/chat/events';
import { formatClock, formatMoment } from '$lib/chat/format';
import type { ToolItem } from '$lib/chat/timeline.svelte';
import TodoLine from '$lib/components/chat/dock/TodoLine.svelte';
import AgentList from '$lib/components/agents/AgentList.svelte';
import AgentView from '$lib/components/agents/AgentView.svelte';
import InteractionCard from '$lib/components/cards/InteractionCard.svelte';
import { CARD_VARIANTS } from '$lib/components/cards/variants';
import StepRow from '$lib/components/chat/rows/StepRow.svelte';
import { en } from '$lib/i18n/en';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { InteractionRequest, Result, SessionEvent } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { sessions, settings } from '$lib/stores';
import type { CardEntry } from '$lib/stores/cards.svelte';
import { CANCEL_ASKED_MS } from '$lib/stores/activity.svelte';
import { SessionsStore } from '$lib/stores/sessions.svelte';
import { agentsView } from '$lib/agents/model';
import { cancelMessage, jobCall, scheduleWords } from './schedule';
import { MAX_PHASES, workflowPlan } from './workflow';

const SCRIPT = `// Written by Claude for this task.
export const meta = {
  name: 'audit-routes',
  description: "Audit every route handler for missing auth checks",
  phases: ['Discover', \`Audit\`, { title: 'Verify', agents: 2 }],
}

phase('Discover')
const found = await agent('List every route file, e.g. src/routes/{a,b}.ts')
`;

let seq = 0;
function ev(kind: string, payload: Record<string, Value> = {}): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: Date.now() - 60_000 + seq,
    sessionId: 's1',
    turnId: null,
    itemId: null,
    kind: { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
  };
}
const textOf = (html: string): string =>
  html
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/\s(?:class|style)="[^"]*"/gu, '')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

function runtime() {
  let handler: EventsHandler = () => {};
  const calls: string[] = [];
  const ok = <T>(data: T) => ({ status: 'ok', data }) as Result<T>;
  const rt: Runtime = {
    ...notConnected,
    available: true,
    sessions: {
      ...notConnected.sessions,
      attachEvents: vi.fn(async (_id, _after, onEvents) => {
        handler = onEvents;
        return ok(true);
      }),
      send: vi.fn(async () => {
        calls.push('send');
        return ok({ outcome: 'sent', itemId: null }) as never;
      }),
      stopTask: vi.fn(async (_id, taskId) => {
        calls.push(`stopTask:${taskId}`);
        return ok(null);
      }),
    },
    interactions: {
      open: vi.fn(async () => ({ status: 'ok', data: [] }) as never),
      answer: vi.fn(async () => {
        calls.push('answer');
        return ok(null);
      }),
    },
  };
  return { rt, calls, emit: (batch: SessionEvent[]) => handler(batch) };
}

async function opened(batch: SessionEvent[]) {
  const r = runtime();
  const store = new SessionsStore(
    () => r.rt,
    { reloadSessions: vi.fn(async () => {}), patchSession: vi.fn(), projectOf: () => 'p1' },
    (run) => run(),
  );
  await store.open('s1');
  r.emit(batch);
  const session = store.get('s1');
  if (!session) throw new Error('the chat did not open');
  return { ...r, store, session };
}

const NOW = Date.now();
/** A chat that launched a workflow, scheduled a cron and a wakeup, and keeps a checklist. */
function work(): SessionEvent[] {
  return [
    ev('processStarted', { pid: 1, perTaskStopAffordance: true, checklist: true }),
    ev('statusChanged', { state: 'idle' }),
    ev('userPrompt', { text: 'audit the routes with a workflow' }),
    ev('statusChanged', { state: 'working' }),
    ev('toolCallStarted', {
      toolUseId: 'wf1',
      name: 'Workflow',
      kind: 'workflow',
      input: { script: SCRIPT },
    }),
    ev('taskStarted', {
      taskId: 'w1',
      runId: 'wf_1',
      toolUseId: 'wf1',
      rootToolUseId: 'wf1',
      depth: 0,
      taskType: 'local_workflow',
      kind: 'workflow',
      workflowName: 'audit-routes',
      description: 'Audit every route handler for missing auth checks',
      background: true,
      ambient: false,
    }),
    ev('toolCallFinished', {
      toolUseId: 'wf1',
      result: { text: 'Workflow launched in background.', truncated: false, bytes: 32 },
      structured: {
        v: 1,
        kind: 'workflow',
        tool: 'Workflow',
        status: 'async_launched',
        taskId: 'w1',
        workflowName: 'audit-routes',
        summary: 'Audit every route handler',
      },
    }),
    ev('backgroundTasksChanged', {
      tasks: [{ taskId: 'w1', runId: 'wf_1', kind: 'workflow', description: 'Audit every route handler' }],
      ambient: 0,
    }),
    ev('toolCallStarted', {
      toolUseId: 'c1',
      name: 'CronCreate',
      kind: 'schedule',
      input: { cron: '*/5 * * * *', prompt: 'Check the deploy', recurring: true },
    }),
    ev('toolCallFinished', { toolUseId: 'c1', result: { text: 'Scheduled job cron_ab12.' } }),
    ev('toolCallStarted', {
      toolUseId: 'k1',
      name: 'ScheduleWakeup',
      kind: 'schedule',
      input: { delaySeconds: 600, reason: 'the build runs' },
    }),
    ev('toolCallFinished', { toolUseId: 'k1', result: { text: 'Wakeup scheduled.' } }),
    ev('scheduleChanged', {
      jobs: [
        {
          id: 'cron:cron_ab12',
          source: 'cron',
          toolUseId: 'c1',
          humanSchedule: 'every 5 minutes',
          recurring: true,
          nextFireAt: NOW + 300_000,
          expiresAt: NOW + 30 * 86_400_000,
        },
        {
          id: 'wakeup:k1',
          source: 'wakeup',
          toolUseId: 'k1',
          humanSchedule: null,
          recurring: false,
          nextFireAt: NOW + 600_000,
          expiresAt: NOW + 900_000,
        },
      ],
      reason: 'scheduled',
    }),
    ev('taskListChanged', {
      source: 'tasks',
      toolUseId: 't3',
      todos: [
        { id: '1', content: 'Read the code', activeForm: 'Reading the code', status: 'completed' },
        { id: '2', content: 'Fix the bug', activeForm: 'Fixing the bug', status: 'in_progress' },
        { id: '3', content: 'Run the tests', activeForm: 'Running the tests', status: 'pending' },
      ],
    }),
  ];
}

describe('a Workflow call plans only what its input says', () => {
  it('reads the name, description and phases from the literal meta', () => {
    const plan = workflowPlan({ script: SCRIPT });
    expect(plan).toMatchObject({
      name: 'audit-routes',
      description: 'Audit every route handler for missing auth checks',
      phases: ['Discover', 'Audit', 'Verify'],
      morePhases: 0,
      source: 'script',
      scriptPath: null,
    });
    expect(plan.script).toBe(SCRIPT);
  });

  it('never guesses: no meta, a computed list, a saved name or a file has no phases', () => {
    expect(workflowPlan({ script: "const meta = { name: 'x', phases: ['a'] }" }).phases).toBeNull();
    const computed = workflowPlan({ script: "export const meta = { name: 'x', phases: names.map(String) }" });
    expect(computed).toMatchObject({ name: 'x', phases: null });
    const template = workflowPlan({ script: 'export const meta = { name: `x`, phases: [`${a}`] }' });
    expect(template.phases).toBeNull();
    expect(workflowPlan({ name: '/deep-research' })).toMatchObject({
      name: '/deep-research',
      phases: null,
      source: 'name',
    });
    expect(workflowPlan({ scriptPath: 'C:\\s\\workflows\\audit.js', script: SCRIPT })).toMatchObject({
      name: 'audit',
      phases: null,
      source: 'scriptPath',
    });
    expect(workflowPlan({ script: SCRIPT, resumeFromRunId: 'wf_9' }).resumeFromRunId).toBe('wf_9');
    expect(workflowPlan(null)).toMatchObject({ name: '', phases: null, source: 'unknown' });
  });

  it('caps a long phase list and keeps escaped quotes', () => {
    const many = Array.from({ length: MAX_PHASES + 3 }, (_, i) => `'P${i}'`).join(', ');
    const plan = workflowPlan({ script: `export const meta = { name: 'it\\'s', phases: [${many}] }` });
    expect(plan.name).toBe("it's");
    expect(plan.phases).toHaveLength(MAX_PHASES);
    expect(plan.morePhases).toBe(3);
  });
});

const workflowRequest = (over: Partial<InteractionRequest> = {}): InteractionRequest => ({
  id: 'r-wf',
  sessionId: 's1',
  itemId: null,
  kind: { type: 'permission' },
  title: 'Workflow',
  payload: { toolName: 'Workflow', toolInput: { script: SCRIPT }, toolUseId: 'wf1', route: 'canUseTool' },
  options: [
    { id: 'allow-once', label: 'Once', kind: 'allowOnce', scope: null, detail: null, scopes: [] },
    {
      id: 'always-0',
      label: 'Always',
      kind: 'allowAlways',
      scope: 'localSettings',
      detail: null,
      scopes: [],
    },
    { id: 'deny', label: 'Deny', kind: 'deny', scope: null, detail: null, scopes: [] },
  ],
  form: null,
  expiresAt: null,
  ...over,
});
const entry = (request: InteractionRequest): CardEntry => ({
  request,
  status: 'open',
  answeredWith: null,
  error: null,
});

describe('the Workflow card (card-variant registry)', () => {
  it('is a permission card with a body of its own, keyed by the tool', () => {
    const request = workflowRequest();
    expect(cardKind(request.kind)).toBe('permission');
    expect(cardVariant(request)).toBe('workflow');
    expect(cardVariant({ ...request, payload: { toolName: 'Bash', toolInput: {} } })).toBe('permission');
    expect(cardVariant({ ...request, kind: { type: 'question' } })).toBe('question');
    expect(en[CARD_VARIANTS.workflow.label]).toBe('Workflow');
    expect(CARD_VARIANTS.workflow.body).toBeTypeOf('function');
    // Without the CLI's own sentence, the title is the workflow's name.
    expect(cardHeadline(request)).toBe('audit-routes');
  });

  it('shows the name, the planned phases, the caution and the runtime’s options', () => {
    const html = render(SlotHarness, {
      props: { component: InteractionCard, props: { entry: entry(workflowRequest()) } },
    }).body;
    const text = textOf(html);
    expect(text).toContain('audit-routes');
    expect(text).toContain('Audit every route handler for missing auth checks');
    expect(html).toContain('data-workflow-phases');
    expect(text).toMatch(/1 Discover → 2 Audit → 3 Verify/u);
    expect(text).toContain('can use much more of your plan’s usage');
    // Ultracode is off for this chat: no note.
    expect(html).not.toContain('data-workflow-ultracode');
    for (const label of ['Once', 'Always', 'Deny']) expect(text).toContain(label);
    // A saved workflow by name: the card says it does not know the phases.
    const named = render(SlotHarness, {
      props: {
        component: InteractionCard,
        props: {
          entry: entry(
            workflowRequest({ payload: { toolName: 'Workflow', toolInput: { name: 'docs-sweep' } } }),
          ),
        },
      },
    }).body;
    expect(textOf(named)).toContain('The request does not list its phases.');
    expect(textOf(named)).toContain('Runs the saved or built-in workflow “docs-sweep”.');
  });

  it('answers only on a click: opening and showing it writes nothing', async () => {
    const { session, calls, emit } = await opened([
      ev('processStarted', { pid: 1 }),
      ev('statusChanged', { state: 'working' }),
    ]);
    emit([ev('interactionOpened', { request: workflowRequest() as unknown as Value })]);
    expect(session.openCards.map((c) => c.request.id)).toEqual(['r-wf']);
    render(SlotHarness, {
      props: { component: InteractionCard, props: { entry: session.openCards[0], focus: true } },
    });
    expect(calls).toEqual([]);
  });

  it('notes Ultracode while it is on for the chat', async () => {
    const { session, emit } = await opened([ev('processStarted', { pid: 1 })]);
    session.options = { ...session.options, ultracode: true };
    emit([ev('interactionOpened', { request: workflowRequest() as unknown as Value })]);
    // The card reads its chat from the global store; here the chat is in its own store.
    const get = vi.spyOn(sessions, 'get').mockImplementation(() => session);
    try {
      const html = render(SlotHarness, {
        props: { component: InteractionCard, props: { entry: session.openCards[0] } },
      }).body;
      expect(html).toContain('data-workflow-ultracode');
      expect(textOf(html)).toContain('Ultracode is on for this chat');
    } finally {
      get.mockRestore();
    }
  });
});

describe('a workflow and a cron appear (Agents panel and rows)', () => {
  it('lists the workflow with its planned phases, the cron and the wakeup', async () => {
    const { session } = await opened(work());
    const view = agentsView(session);
    const list = textOf(
      render(AgentList, { props: { view, marked: new Set<string>(), onopen: () => {} } }).body,
    );
    expect(list).toContain('Working Audit every route handler for missing auth checks');
    expect(list).toContain(`Background Check the deploy ${formatMoment(NOW + 300_000)}`);
    expect(list).toContain(`the build runs ${formatMoment(NOW + 600_000)}`);
    const node = view.find('w1');
    if (node?.type !== 'agent') throw new Error('no workflow');
    expect(node).toMatchObject({
      kind: 'workflow',
      title: 'Audit every route handler for missing auth checks',
    });
    const one = render(AgentView, {
      props: { node, view, session, cwd: null, onback: () => {}, onopen: () => {} },
    }).body;
    const text = textOf(one);
    expect(text).toContain('Workflow');
    expect(text).toContain('Phases Discover Audit Verify');
    expect(text).toContain('Task Audit every route handler for missing auth checks');
    // A workflow has no model, and no steps while no frame came under its call.
    expect(text).not.toContain('Model');
    expect(text).not.toContain('Steps');
    expect(text).toContain('Stop this workflow');
  });

  it('the Workflow row follows its run; the cron row says when it fires next', async () => {
    const { session, store, emit } = await opened(work());
    // The rows read the global store's chats; here the chat is in its own store.
    const owner = vi.spyOn(sessions, 'taskOwner').mockImplementation(() => session);
    const job = vi
      .spyOn(sessions, 'jobForTool')
      .mockImplementation((id) => session.parts.activity.schedule.find((j) => j.toolUseId === id) ?? null);
    try {
      emit([ev('taskProgress', { taskId: 'w1', usage: { tokens: 9100, toolUses: 3, durationMs: 31_000 } })]);
      const row = (key: string) =>
        textOf(
          render(StepRow, {
            props: {
              step: { kind: 'call', key, item: session.timeline.get(key) as ToolItem },
              cwd: null,
              open: false,
              onToggle: () => {},
            },
          }).body,
        );
      // What came of it in a word; the counts are the Agents panel's.
      expect(row('wf1')).toMatch(/Started workflow audit-routes running/u);
      expect(row('wf1')).not.toContain('tokens');
      expect(row('c1')).toContain(`next ${formatClock(NOW + 300_000)}`);
      emit([ev('taskEnded', { taskId: 'w1', toolUseId: 'wf1', status: 'completed', summary: 'done' })]);
      expect(row('wf1')).toContain('finished');
      expect(store.get('s1')).toBe(session);
    } finally {
      owner.mockRestore();
      job.mockRestore();
    }
  });

  it('the workflow’s Stop writes stop_task on the click, and nothing before it', async () => {
    const { store, session, calls } = await opened(work());
    expect(calls).toEqual([]);
    expect(await store.activity.stopMany(session, ['w1'])).toEqual({ sent: 1, failed: 0, error: null });
    expect(calls).toEqual(['stopTask:w1']);
    expect(agentsView(session).find('w1')).toMatchObject({ stopping: true });
  });
});

describe('"Cancel this schedule" asks Claude as the user', () => {
  it('sends a message for Claude on the click, then waits for the job to go', async () => {
    const { store, session, calls, emit } = await opened(work());
    const [cron, wakeup] = session.parts.activity.schedule;
    if (!cron || !wakeup) throw new Error('no jobs');
    expect(calls).toEqual([]);
    expect(await store.activity.cancelSchedule(session, cron)).toBe(true);
    expect(calls).toEqual(['send']);
    const sent = session.timeline.lastUserMessage();
    expect(sent?.text).toBe(
      'Please cancel the scheduled job cron_ab12 (every 5 minutes, “Check the deploy”).',
    );
    expect(session.parts.activity.askedToCancel.has(cron.id)).toBe(true);
    // Asked once: a second click sends nothing.
    expect(await store.activity.cancelSchedule(session, cron)).toBe(false);
    expect(calls).toEqual(['send']);
    // The job is gone: nothing waits for it any more.
    emit([
      ev('scheduleChanged', { jobs: [{ id: 'wakeup:k1', source: 'wakeup', toolUseId: 'k1' }], reason: 'x' }),
    ]);
    expect(session.parts.activity.askedToCancel.size).toBe(0);
    // The wakeup names when it fires and what it was for.
    expect(await store.activity.cancelSchedule(session, wakeup)).toBe(true);
    expect(session.timeline.lastUserMessage()?.text).toBe(
      `Please cancel the wakeup you scheduled at ${formatClock(NOW + 600_000)} (“the build runs”) and do not schedule another one.`,
    );
    // Without a process nothing fires: nothing is sent.
    emit([ev('processExited', { exitCode: 0 })]);
    expect(await store.activity.cancelSchedule(session, cron)).toBe(false);
    expect(calls).toEqual(['send', 'send']);
  });

  it('asks again on a click once a minute passed and the job is still there', async () => {
    vi.useFakeTimers();
    try {
      const { store, session, calls } = await opened(work());
      const [cron] = session.parts.activity.schedule;
      if (!cron) throw new Error('no job');
      expect(await store.activity.cancelSchedule(session, cron)).toBe(true);
      vi.advanceTimersByTime(CANCEL_ASKED_MS - 1);
      expect(await store.activity.cancelSchedule(session, cron)).toBe(false);
      expect(session.parts.activity.askedToCancel.has(cron.id)).toBe(true);
      vi.advanceTimersByTime(2);
      // Claude did not cancel it: the button works again, and the click asks again.
      expect(session.parts.activity.askedToCancel.has(cron.id)).toBe(false);
      expect(await store.activity.cancelSchedule(session, cron)).toBe(true);
      expect(calls).toEqual(['send', 'send']);
      expect(session.parts.activity.askedToCancel.has(cron.id)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a refused send leaves the job as it was; a later ask keeps its own minute', async () => {
    vi.useFakeTimers();
    try {
      const { store, session, rt } = await opened(work());
      const [cron] = session.parts.activity.schedule;
      if (!cron) throw new Error('no job');
      const send = rt.sessions.send;
      rt.sessions.send = vi.fn(async () => ({
        status: 'error' as const,
        error: { kind: 'refused' as const, code: 'busy', message: 'busy' },
      }));
      expect(await store.activity.cancelSchedule(session, cron)).toBe(false);
      expect(session.parts.activity.askedToCancel.size).toBe(0);
      rt.sessions.send = send;
      vi.advanceTimersByTime(CANCEL_ASKED_MS / 2);
      expect(await store.activity.cancelSchedule(session, cron)).toBe(true);
      // The refused ask's minute ends; the later one's goes on.
      vi.advanceTimersByTime(CANCEL_ASKED_MS / 2 + 1);
      expect(session.parts.activity.askedToCancel.has(cron.id)).toBe(true);
      vi.advanceTimersByTime(CANCEL_ASKED_MS / 2);
      expect(session.parts.activity.askedToCancel.has(cron.id)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('builds its words from the job and its call', () => {
    const job = {
      id: 'cron:x1',
      source: 'cron' as const,
      toolUseId: null,
      humanSchedule: null,
      recurring: false,
      nextFireAt: null,
      expiresAt: null,
    };
    const call = jobCall(job, () => undefined);
    expect(call).toEqual({ prompt: null, cron: null });
    expect(cancelMessage(job, call, String)).toBe('Please cancel the scheduled job x1.');
    expect(scheduleWords({ humanSchedule: 'every weekday at 9:00' })).toBe('Every weekday at 9:00');
  });
});

describe('Claude’s checklist (task tools)', () => {
  it('keeps the ids and where the list came from', () => {
    const e = chatEvent(
      ev('taskListChanged', {
        source: 'tasks',
        todos: [{ id: '7', content: 'Ship', activeForm: 'Shipping', status: 'pending' }],
      }),
    ) as Extract<ChatEvent, { type: 'todos' }>;
    expect(e.source).toBe('tasks');
    expect(e.todos).toEqual([{ id: '7', content: 'Ship', activeForm: 'Shipping', status: 'pending' }]);
    expect(todosOf([{ content: 'Old', activeForm: 'Old', status: 'completed' }])[0]?.id).toBeNull();
    const legacy = chatEvent(ev('taskListChanged', { todos: [] })) as Extract<ChatEvent, { type: 'todos' }>;
    expect(legacy.source).toBe('todo');
  });

  it('is one line above the composer: what is done now, and how far it is', async () => {
    const { session } = await opened(work());
    const html = render(TodoLine, { props: { session } }).body;
    expect(html).toContain('data-todo-line');
    expect(textOf(html)).toContain('Fixing the bug');
    expect(textOf(html)).not.toContain('Run the tests');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-valuenow="33');
  });

  it('never stands above the composer while the setting Checklist is off', async () => {
    const { session } = await opened(work());
    const get = settings.get.bind(settings);
    const off = vi
      .spyOn(settings, 'get')
      .mockImplementation(((key) => (key === 'chat.checklist' ? false : get(key))) as typeof settings.get);
    try {
      expect(render(TodoLine, { props: { session } }).body).not.toContain('data-todo-line');
    } finally {
      off.mockRestore();
    }
    expect(render(TodoLine, { props: { session } }).body).toContain('data-todo-line');
  });

  it('records whether the process started with the task tools', async () => {
    const on = await opened(work());
    expect(on.session.parts.activity.taskTools).toBe(true);
    const off = await opened([ev('processStarted', { pid: 1, checklist: false })]);
    expect(off.session.parts.activity.taskTools).toBe(false);
    const unknown = await opened([ev('processStarted', { pid: 1 })]);
    expect(unknown.session.parts.activity.taskTools).toBeNull();
  });
});
