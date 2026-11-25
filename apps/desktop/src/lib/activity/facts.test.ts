// AI-1: what the app knows about an agent (docs/design/redesign/agents-inbox.md 6.1): what it
// was asked, its model, its answer, why it failed, whether it waits out an API error, and its
// tokens, which a reload keeps; and when a background command stops on its own (B9).

import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import ActivityTab from '$lib/components/activity/ActivityTab.svelte';
import SubagentBlock from '$lib/components/chat/rows/SubagentBlock.svelte';
import { chatEvent, type ChatEvent } from '$lib/chat/events';
import { modelName } from '$lib/chat/models';
import { ChatTimeline, SubagentItem } from '$lib/chat/timeline.svelte';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { Result, SessionEvent } from '$lib/runtime/types';
import type { BackgroundTask } from '$lib/stores/activity.svelte';
import { SessionsStore, type LiveSession } from '$lib/stores/sessions.svelte';
import { kTokens1 } from '$lib/usage/tokens';
import {
  BACKGROUND_LIMIT_MAX_MS,
  BACKGROUND_LIMIT_MS,
  callTimeout,
  callTokens,
  commandStopsAt,
  taskFacts,
} from './model';
import b3 from '../../../../../fixtures/claude/2.1.331/events/b3-background.json';

let seq = 0;
function ev(
  kind: string,
  payload: Record<string, Value> = {},
  extra: Partial<SessionEvent> = {},
): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: 1_000_000 + seq,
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
const parse = (e: SessionEvent): ChatEvent | null => chatEvent(e);

/** What the Activity tab of a chat reads. */
const shown = (session: LiveSession): string =>
  render(ActivityTab, { props: { session, cwd: null } })
    .body.replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ');

/** A chat whose events a test sends. */
async function chat(): Promise<{ session: LiveSession; emit: (...batch: SessionEvent[]) => void }> {
  let handler: EventsHandler = () => {};
  const rt: Runtime = {
    ...notConnected,
    available: true,
    sessions: {
      ...notConnected.sessions,
      attachEvents: vi.fn(async (_id, _after, onEvents) => {
        handler = onEvents;
        return { status: 'ok', data: true } as Result<boolean>;
      }),
    },
    interactions: { open: vi.fn(async () => ({ status: 'ok', data: [] }) as never), answer: vi.fn() },
  };
  const store = new SessionsStore(
    () => rt,
    { reloadSessions: vi.fn(async () => {}), patchSession: vi.fn(), projectOf: () => 'p1' },
    (run) => run(),
  );
  await store.open('s1');
  const session = store.get('s1') as LiveSession;
  return { session, emit: (...batch) => handler(batch) };
}

const PROMPT = 'Map how a session starts. List every caller.';
const usage = (input: number, cacheWrite: number, output: number, cacheRead = 0) => ({
  input,
  output,
  cacheRead,
  cacheWrite,
});

/** A process, a turn, and an agent launched in the background. */
const launch = (): SessionEvent[] => [
  ev('processStarted', { pid: 1 }),
  ev('userPrompt', { text: 'trace it' }),
  ev('statusChanged', { state: 'working' }),
  ev('toolCallStarted', {
    toolUseId: 'call1',
    name: 'Agent',
    kind: 'task',
    input: { subagent_type: 'Explore', description: 'Trace how a session starts', prompt: PROMPT },
  }),
  ev('backgroundTasksChanged', {
    tasks: [{ taskId: 'a1', kind: 'agent', description: 'Trace how a session starts' }],
    ambient: 0,
  }),
  ev('taskStarted', {
    taskId: 'a1',
    runId: 'r1',
    toolUseId: 'call1',
    rootToolUseId: 'call1',
    depth: 1,
    kind: 'agent',
    subagentType: 'Explore',
    description: 'Trace how a session starts',
    prompt: PROMPT,
    background: true,
    ambient: false,
  }),
  ev('toolCallFinished', {
    toolUseId: 'call1',
    result: { text: 'Async agent launched successfully.', truncated: false, bytes: 34 },
    background: { status: 'async_launched', taskId: 'a1' },
    structured: {
      v: 1,
      kind: 'agent',
      tool: 'Agent',
      status: 'async_launched',
      agentId: 'a1',
      resolvedModel: 'claude-sonnet-5-5',
    },
  }),
];
const response = (messageId: string, over: Record<string, Value> = {}) =>
  ev('agentUsage', {
    toolUseId: 'call1',
    agentId: 'a1',
    messageId,
    model: 'claude-sonnet-5-5',
    usage: usage(2, 20_598, 8),
    ...over,
  });
const progress = (tokens: number) =>
  ev(
    'taskProgress',
    { taskId: 'a1', runId: 'r1', usage: { tokens, toolUses: 3, durationMs: 900 }, lastTool: 'Read' },
    { seq: 0 },
  );

describe('the events', () => {
  it('reads the usage of a response, tolerantly', () => {
    expect(
      parse(ev('usageUpdated', { messageId: 'm1', usage: usage(2, 3, 4, 5), model: 'm', contextTokens: 10 })),
    ).toMatchObject({
      type: 'usage',
      messageId: 'm1',
      usage: { input: 2, cacheWrite: 3, output: 4, cacheRead: 5 },
      model: 'm',
      contextTokens: 10,
    });
    // An event of before, and broken figures.
    expect(parse(ev('usageUpdated', { contextTokens: 10 }))).toMatchObject({ messageId: null, usage: null });
    expect(parse(ev('usageUpdated', { usage: { input: 'x', output: -4 } }))).toMatchObject({
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
    expect(parse(response('m1'))).toMatchObject({
      type: 'agentUsage',
      toolUseId: 'call1',
      agentId: 'a1',
      messageId: 'm1',
      model: 'claude-sonnet-5-5',
    });
    expect(parse(response('m1', { agentId: null, model: '' }))).toMatchObject({ agentId: null, model: null });
    const broken: Record<string, Value>[] = [{ toolUseId: '' }, { messageId: null }, { usage: 3 }];
    for (const over of broken) expect(parse(response('m1', over))).toBeNull();
  });

  it('reads the totals of a turn, a failed one included, and the start of a new conversation', () => {
    const modelUsage: Value = [
      {
        model: 'claude-opus-5-5',
        inputTokens: 5,
        outputTokens: 9,
        cacheReadTokens: 40,
        cacheWriteTokens: 3,
        costUsd: 1,
      },
      { model: '', inputTokens: 5 },
      'odd',
    ];
    const row = { model: 'claude-opus-5-5', input: 5, output: 9, cacheRead: 40, cacheWrite: 3 };
    expect(parse(ev('turnCompleted', { usage: {}, modelUsage }))).toMatchObject({ modelUsage: [row] });
    expect(parse(ev('turnFailed', { subtype: 'x', modelUsage }))).toMatchObject({ modelUsage: [row] });
    expect(parse(ev('turnCompleted', { usage: {} }))).toMatchObject({ modelUsage: null });
    expect(parse(ev('turnFailed', { modelUsage: [] }))).toMatchObject({ modelUsage: null });
    expect(parse(ev('vendorSessionStarted', { source: 'reset' }))).toMatchObject({
      type: 'init',
      reset: true,
    });
    expect(parse(ev('vendorSessionStarted', { source: 'init' }))).toMatchObject({ reset: false });
  });

  it('reads what a task was asked and whether its end is its answer', () => {
    const [start] = [parse(launch()[5] as SessionEvent)];
    expect(start).toMatchObject({ type: 'taskStarted', prompt: PROMPT });
    expect(parse(ev('taskStarted', { taskId: 'x', prompt: '  ' }))).toMatchObject({ prompt: null });
    expect(parse(ev('taskEnded', { taskId: 'x', status: 'completed', report: true }))).toMatchObject({
      report: true,
    });
    expect(parse(ev('taskEnded', { taskId: 'x', status: 'completed', report: 'yes' }))).toMatchObject({
      report: false,
    });
  });
});

describe('an agent task', () => {
  it('keeps what it was asked and the model its launch named, then the one that answers', async () => {
    const { session, emit } = await chat();
    const activity = session.parts.activity;
    emit(...launch());
    expect(activity.tasks.get('a1')).toMatchObject({
      prompt: PROMPT,
      model: 'claude-sonnet-5-5',
      report: false,
    });
    expect((session.timeline.get('call1') as SubagentItem).launch?.resolvedModel).toBe('claude-sonnet-5-5');
    expect((session.timeline.get('call1') as SubagentItem).result).toBeNull();
    emit(response('m1', { model: 'claude-haiku-5-5' }));
    expect(activity.tasks.get('a1')?.model).toBe('claude-haiku-5-5');
    emit(response('m2', { model: null }));
    expect(activity.tasks.get('a1')?.model).toBe('claude-haiku-5-5');
    expect(activity.usageOf({ toolUseId: 'call1' })?.model).toBe('claude-haiku-5-5');
    expect(activity.usageOf({ toolUseId: null })).toBeUndefined();
  });

  it('takes a model that came before its start, and none for a task that is no agent', async () => {
    const { session, emit } = await chat();
    emit(ev('processStarted', { pid: 1 }), response('m1', { agentId: 'a9', toolUseId: 'call9' }));
    emit(ev('taskStarted', { taskId: 'a9', toolUseId: 'call9', kind: 'agent', background: true }));
    expect(session.parts.activity.tasks.get('a9')?.model).toBe('claude-sonnet-5-5');
    // A workflow's agents answer under its call; the workflow itself has no model.
    emit(ev('taskStarted', { taskId: 'w1', toolUseId: 'wf', kind: 'workflow', background: true }));
    emit(response('m2', { agentId: 'inner', toolUseId: 'wf' }));
    expect(session.parts.activity.tasks.get('w1')?.model).toBeNull();
    expect(session.parts.activity.agentUsage.get('wf')?.context).toBe(20_600);
  });

  it('says why it failed, that its end is its answer, and starts anew when it is resumed', async () => {
    const { session, emit } = await chat();
    const task = () => session.parts.activity.tasks.get('a1');
    emit(...launch());
    emit(ev('taskUpdated', { taskId: 'a1', status: 'failed', error: 'API Error: 500' }));
    expect(task()?.error).toBe('API Error: 500');
    emit(ev('taskEnded', { taskId: 'a1', status: 'failed', summary: 'Agent failed', report: false }));
    expect(task()).toMatchObject({ status: 'failed', error: 'API Error: 500', report: false });
    expect(shown(session)).toContain('API Error: 500');
    emit(ev('taskStarted', { taskId: 'a1', runId: 'r2', toolUseId: 'msg', kind: 'agent', background: true }));
    expect(task()).toMatchObject({
      status: 'running',
      toolUseId: 'call1',
      prompt: PROMPT,
      error: null,
      summary: null,
      endedAt: null,
    });
    emit(ev('taskEnded', { taskId: 'a1', status: 'completed', summary: '## Found it', report: true }));
    expect(task()).toMatchObject({ status: 'completed', summary: '## Found it', report: true, error: null });
    // Its answer is Markdown for its own view, not a line of a row.
    expect(shown(session)).not.toContain('## Found it');
    // An answer of nothing is none.
    emit(ev('taskStarted', { taskId: 'a1', runId: 'r3', kind: 'agent', background: true }));
    emit(ev('taskEnded', { taskId: 'a1', status: 'completed', summary: '', report: true }));
    expect(task()).toMatchObject({ summary: null, report: false });
  });

  it('waits out an API error until it goes on, ends or its process does', async () => {
    const { session, emit } = await chat();
    const task = () => session.parts.activity.tasks.get('a1');
    const beat = (retry: Record<string, Value> | null, taskId: string | null = 'a1') =>
      ev('toolProgress', { toolUseId: 'call1', taskId, ...(retry ? { retry } : {}) }, { seq: 0 });
    emit(...launch());
    emit(beat({ attempt: 2, maxRetries: 10 }));
    expect(task()?.retry).toEqual({ attempt: 2, maxRetries: 10 });
    // A heartbeat that names no task says nothing about it; progress means that it goes on.
    emit(beat(null, null));
    expect(task()?.retry).toEqual({ attempt: 2, maxRetries: 10 });
    emit(progress(900));
    expect(task()?.retry).toBeNull();
    emit(beat({ attempt: 3, maxRetries: 10 }), beat(null));
    expect(task()?.retry).toBeNull();
    emit(beat({ attempt: 4, maxRetries: 10 }), ev('processExited', { exitCode: 0 }));
    expect(task()).toMatchObject({ status: 'stopped', retry: null });
    // An ended task waits for nothing.
    emit(beat({ attempt: 5, maxRetries: 10 }));
    expect(task()?.retry).toBeNull();
  });
});

describe('the block of an agent in the chat', () => {
  const ANSWER = '## Found it\n\n1. `a` in **b**';
  /** What the open block reads (it opens by itself only while its agent works). */
  const block = (item: SubagentItem): string => {
    const open = new SubagentItem(item.key, null, item.startedAt);
    Object.assign(open, { background: item.background, taskStatus: item.taskStatus });
    Object.assign(open, { summary: item.summary, report: item.report, result: item.result });
    return render(SubagentBlock, { props: { item: open, cwd: null } })
      .body.replace(/<!--[\s\S]*?-->/gu, '')
      .replace(/<[^>]+>/gu, ' ')
      .replace(/\s+/gu, ' ');
  };
  const REPORT = 'Report';

  it('shows its answer as a report, whether or not its chat runs or the agent goes on', async () => {
    const { session, emit } = await chat();
    emit(...launch());
    const item = session.timeline.get('call1') as SubagentItem;
    expect([item.report, block(item)]).toEqual([false, expect.not.stringContaining(REPORT)]);
    emit(ev('taskEnded', { taskId: 'a1', status: 'completed', summary: ANSWER, report: true }));
    const answered = () => {
      expect([item.report, item.summary]).toEqual([true, ANSWER]);
      expect(block(item)).toContain(REPORT);
      expect(block(item)).not.toContain('## Found it');
    };
    answered();
    // It is resumed: the task starts over, the block keeps its answer, also when its process ends.
    emit(ev('taskStarted', { taskId: 'a1', runId: 'r2', toolUseId: 'msg', kind: 'agent', background: true }));
    expect(session.parts.activity.tasks.get('a1')).toMatchObject({ report: false, summary: null });
    answered();
    emit(ev('processExited', { exitCode: 0 }));
    answered();
    // Without an owner chat (a branch shows its parent's history): the timeline alone.
    const history = new ChatTimeline((run) => run());
    const rows = [
      ...launch(),
      ev('taskEnded', { toolUseId: 'call1', status: 'completed', summary: ANSWER, report: true }),
    ];
    history.apply(rows.map(parse).filter((e): e is ChatEvent => e !== null));
    const inherited = history.get('call1') as SubagentItem;
    expect(block(inherited)).toContain(REPORT);
    expect(block(inherited)).not.toContain('## Found it');
  });

  it('shows the CLI’s line about its end as a line, and no report for an answer of nothing', async () => {
    const { session, emit } = await chat();
    emit(...launch());
    const item = session.timeline.get('call1') as SubagentItem;
    emit(ev('taskEnded', { taskId: 'a1', status: 'stopped', summary: 'Agent was stopped', report: false }));
    expect(block(item)).toContain('Agent was stopped');
    expect(block(item)).not.toContain(REPORT);
    emit(ev('taskEnded', { taskId: 'a1', status: 'completed', summary: ' ', report: true }));
    expect([item.report, item.summary]).toEqual([false, null]);
    expect(block(item)).not.toContain(REPORT);
  });
});

describe('the tokens of an agent', () => {
  const tokens = (session: LiveSession): number | null => {
    const activity = session.parts.activity;
    const task = activity.tasks.get('a1');
    return task ? taskFacts(task, task.startedAt, { usage: activity.usageOf(task) }).tokens : null;
  };

  it('are the larger of the CLI count and its responses while it runs, then the final count', async () => {
    const { session, emit } = await chat();
    emit(...launch());
    expect(tokens(session)).toBeNull();
    emit(response('m1'));
    expect(tokens(session)).toBe(20_608);
    emit(progress(900));
    expect(tokens(session)).toBe(20_608);
    emit(progress(48_100));
    expect(tokens(session)).toBe(48_100);
    emit(response('m2', { usage: usage(2, 4_000, 8, 20_600) }));
    expect(tokens(session)).toBe(48_100);
    emit(
      ev('taskEnded', {
        taskId: 'a1',
        status: 'completed',
        usage: { tokens: 49_000, toolUses: 5, durationMs: 1 },
      }),
    );
    expect(tokens(session)).toBe(49_000);
  });

  it('do not fall back to its last progress when its end carries no count', async () => {
    const work = [...launch(), response('m1')];
    const later = response('m2', { usage: usage(2, 4_000, 8, 20_600) });
    const ends: SessionEvent[] = [
      // A Stop: the real CLI's notification of a stopped task has no usage (b3-background).
      ev('taskEnded', { taskId: 'a1', status: 'stopped', summary: 'Agent was stopped', usage: null }),
      ev('processExited', { exitCode: 0 }),
      ev('backgroundTasksChanged', { tasks: [], ambient: 0 }),
    ];
    for (const end of ends) {
      const { session, emit } = await chat();
      emit(...work, progress(20_606), later);
      expect(tokens(session)).toBe(24_618);
      emit(end);
      expect(session.parts.activity.tasks.get('a1')?.status).not.toBe('running');
      expect(tokens(session)).toBe(24_618);
      // A reload knows the same.
      const after = await chat();
      after.emit(...work, later, end);
      expect(tokens(after.session)).toBe(24_618);
    }
    // Progress that says more stays, while it is known.
    const { session, emit } = await chat();
    emit(...work, progress(31_000), ends[0] as SessionEvent);
    expect(tokens(session)).toBe(31_000);
    // Its final count, also when it is less; a second end without one does not lose it.
    emit(ev('taskStarted', { taskId: 'a1', runId: 'r2', toolUseId: 'msg', kind: 'agent', background: true }));
    emit(ev('taskEnded', { taskId: 'a1', status: 'completed', usage: { tokens: 24_900 } }));
    emit(ev('taskEnded', { taskId: 'a1', status: 'stopped' }));
    expect(tokens(session)).toBe(24_900);
  });

  it('and its time run to its end, not to its last progress', async () => {
    const { session, emit } = await chat();
    emit(...launch(), progress(900));
    const task = () => session.parts.activity.tasks.get('a1') as BackgroundTask;
    const { startedAt } = task();
    expect(taskFacts(task(), startedAt + 5_000).elapsedMs).toBe(5_000);
    emit(ev('taskEnded', { taskId: 'a1', status: 'stopped' }, { ts: startedAt + 61_000 }));
    expect(taskFacts(task(), startedAt + 900_000).elapsedMs).toBe(61_000);
    // The CLI's own time, when its end has one.
    const done = (usage: Record<string, Value>) =>
      ev('taskEnded', { taskId: 'a1', status: 'completed', usage }, { ts: startedAt + 61_000 });
    emit(done({ tokens: 1, toolUses: 1, durationMs: 58_000 }));
    expect(taskFacts(task(), startedAt + 900_000).elapsedMs).toBe(58_000);
    emit(done({ tokens: 1 }));
    expect(taskFacts(task(), startedAt + 900_000).elapsedMs).toBe(61_000);
  });

  it('of a foreground agent are its call’s, when its task has no count', async () => {
    const result = (totalTokens: number) =>
      ev('toolCallFinished', {
        toolUseId: 'call2',
        result: { text: 'Found it.', truncated: false, bytes: 9 },
        structured: { v: 1, kind: 'agent', tool: 'Agent', status: 'completed', agentId: 'a2', totalTokens },
      });
    const foreground = [
      ev('processStarted', { pid: 1 }),
      ev('userPrompt', { text: 'trace it' }),
      ev('toolCallStarted', {
        toolUseId: 'call2',
        name: 'Agent',
        kind: 'task',
        input: { description: 'Look' },
      }),
      ev('taskStarted', {
        taskId: 'a2',
        runId: 'r1',
        toolUseId: 'call2',
        rootToolUseId: 'call2',
        kind: 'agent',
        description: 'Look',
        background: false,
      }),
      response('m1', { agentId: 'a2', toolUseId: 'call2' }),
    ];
    const { session, emit } = await chat();
    const activity = session.parts.activity;
    const task = () => activity.tasks.get('a2') as BackgroundTask;
    const count = () =>
      taskFacts(task(), task().startedAt, {
        usage: activity.usageOf(task()),
        total: callTokens(session.timeline.get('call2')),
      }).tokens;
    emit(...foreground);
    expect([callTokens(session.timeline.get('call2')), callTokens(undefined), count()]).toEqual([
      null,
      null,
      20_608,
    ]);
    emit(
      result(21_400),
      ev('taskEnded', { taskId: 'a2', toolUseId: 'call2', status: 'completed', usage: null }),
    );
    expect(count()).toBe(21_400);
    expect(shown(session)).toContain('21k tokens');
    // Resumed in the background it goes on: that count was its first run's.
    emit(
      ev('taskStarted', { taskId: 'a2', runId: 'r2', toolUseId: 'msg', kind: 'agent', background: true }),
      response('m2', { agentId: 'a2', toolUseId: 'msg', usage: usage(2, 9_000, 8, 20_600) }),
      ev('taskEnded', { taskId: 'a2', status: 'stopped', usage: null }),
    );
    expect(count()).toBe(29_618);
  });

  it('go on when it is resumed, under whatever call that was', async () => {
    const { session, emit } = await chat();
    emit(...launch(), response('m1'));
    emit(ev('taskEnded', { taskId: 'a1', status: 'completed', usage: { tokens: 20_700, toolUses: 1 } }));
    expect(tokens(session)).toBe(20_700);
    emit(
      ev('taskStarted', {
        taskId: 'a1',
        runId: 'r2',
        toolUseId: 'call2',
        rootToolUseId: 'call1',
        kind: 'agent',
        background: true,
      }),
    );
    expect(tokens(session)).toBe(20_700);
    emit(response('m2', { toolUseId: 'call2', usage: usage(2, 4_000, 8, 20_600) }));
    expect(tokens(session)).toBe(24_602 + 16);
    emit(response('m2', { toolUseId: 'call2', usage: usage(2, 4_000, 30, 20_600) }));
    expect(tokens(session)).toBe(24_602 + 38);
    expect([...session.parts.activity.agentUsage.keys()]).toEqual(['call1']);
  });

  it('survive a reload: the stored responses give them back before the next progress', async () => {
    const before = await chat();
    const stored = [...launch(), response('m1'), response('m2', { usage: usage(2, 4_000, 8, 20_600) })];
    before.emit(...stored, progress(24_620));
    expect(tokens(before.session)).toBe(24_620);
    // The webview reloads: transient progress is gone, the stored events replay.
    const after = await chat();
    after.emit(...stored);
    expect(after.session.parts.activity.tasks.get('a1')?.usage).toBeNull();
    expect(tokens(after.session)).toBe(24_602 + 16);
    expect(shown(after.session)).toContain('25k tokens');
  });
});

describe('the real agent (b3)', () => {
  it('has the model Haiku 5.5 and 20.6k tokens, its prompt and its answer', async () => {
    const { session, emit } = await chat();
    const rows = b3 as unknown as Pick<SessionEvent, 'kind' | 'ts' | 'payload'>[];
    const at = rows.findIndex((r) => r.kind.type === 'taskEnded');
    const send = (list: typeof rows) => emit(...list.map((r) => ev('', {}, r)));
    send(rows.slice(0, at));
    const activity = session.parts.activity;
    const task = () => activity.tasks.get('a2a24abab4b24dfab') as BackgroundTask;
    const count = () => taskFacts(task(), task().startedAt, { usage: activity.usageOf(task()) }).tokens;
    expect(modelName(task().model)).toBe('Haiku 5.5');
    expect(task().prompt).toBe('Reply with only the word SUBDONE. Use no tools.');
    // Before its end: what its one response says (one token less, the placeholder's).
    expect([count(), kTokens1(count())]).toEqual([20_599, '20.6k']);
    send(rows.slice(at));
    expect([count(), kTokens1(count())]).toEqual([20_600, '20.6k']);
    expect(task()).toMatchObject({ status: 'completed', summary: 'SUBDONE', report: true, error: null });
    expect(session.timeline.tokens.total).toBe(39_391);
    // The command beside it has neither a model nor an answer.
    expect(activity.tasks.get('b4x6ulr4d')).toMatchObject({
      kind: 'shell',
      model: null,
      report: false,
      prompt: null,
    });
  });
});

describe('when a background command stops on its own (B9)', () => {
  const shell = (session: LiveSession) => {
    const task = session.parts.activity.tasks.get('bash_1') as BackgroundTask;
    return taskFacts(task, task.startedAt, { timeoutMs: callTimeout(session.timeline.get('sh1')) }).stopsAt;
  };
  const command = async (input: Record<string, Value>, name = 'Bash') => {
    const { session, emit } = await chat();
    emit(
      ev('processStarted', { pid: 1 }),
      ev('toolCallStarted', { toolUseId: 'sh1', name, kind: 'bash', input }),
      ev(
        'taskStarted',
        { taskId: 'bash_1', toolUseId: 'sh1', kind: 'shell', background: true },
        { ts: 1_000 },
      ),
    );
    return shell(session);
  };
  const MIN = 60_000;

  it('after 30 minutes, or at its own longer limit, at most after 2 hours', async () => {
    expect([BACKGROUND_LIMIT_MS, BACKGROUND_LIMIT_MAX_MS]).toEqual([30 * MIN, 120 * MIN]);
    expect(await command({ command: 'npm run dev', run_in_background: true })).toBe(1_000 + 30 * MIN);
    expect(await command({ command: 'x', timeout: 10 * MIN })).toBe(1_000 + 30 * MIN);
    expect(await command({ command: 'x', timeout: 45 * MIN })).toBe(1_000 + 45 * MIN);
    expect(await command({ command: 'x', timeout: '5400000' }, 'PowerShell')).toBe(1_000 + 90 * MIN);
    expect(await command({ command: 'x', timeout: 600 * MIN })).toBe(1_000 + 120 * MIN);
    for (const odd of [-5, 0, 'soon', null, true, {}, Number.NaN])
      expect(await command({ command: 'x', timeout: odd as Value }), String(odd)).toBe(1_000 + 30 * MIN);
    expect(commandStopsAt(0, null)).toBe(30 * MIN);
  });

  it('reads the limit of a command only', () => {
    const t = new ChatTimeline((run) => run());
    t.apply(
      [
        ev('toolCallStarted', { toolUseId: 'r', name: 'Read', kind: 'read', input: { timeout: 99 } }),
        ev('toolCallStarted', { toolUseId: 'b', name: 'Bash', kind: 'bash', input: { bytes: 400_000 } }),
      ].map((e) => parse(e) as ChatEvent),
    );
    expect([callTimeout(undefined), callTimeout(t.get('r')), callTimeout(t.get('b'))]).toEqual([
      null,
      null,
      null,
    ]);
  });
});
