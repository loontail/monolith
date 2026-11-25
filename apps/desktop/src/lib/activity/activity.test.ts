// W3-01a: the activity line, the Activity tab and Stop (docs/design/activity.md). The
// line's states in ux-audit P0-2's precedence; the Running tree follows `parentTaskId`;
// Finished keeps the last 50; counts come from the CLI's live set; a background agent and a
// background shell show with live counts; Stop writes `stop_task` only after the click (and
// the row's question for agents); Esc leaves background agents running and shows the note;
// "Stop all" and "Stop chat" list what ends; the output tail reads on the click and then
// only while its expander shows.
import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { Result, SessionEvent, TaskOutputView } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from '$lib/chat/events';
import { ChatTimeline } from '$lib/chat/timeline.svelte';
import { STOP_CONFIRM_MS, type BackgroundTask } from '$lib/stores/activity.svelte';
import { SessionsStore } from '$lib/stores/sessions.svelte';
import ActivityLine from '$lib/components/activity/ActivityLine.svelte';
import ActivityTab from '$lib/components/activity/ActivityTab.svelte';
import KeptNote from '$lib/components/activity/KeptNote.svelte';
import StopConfirm from '$lib/components/chat/StopConfirm.svelte';
import TurnFooter from '$lib/components/chat/rows/TurnFooter.svelte';
import type { TurnItem } from '$lib/chat/timeline.svelte';
import {
  BACKGROUND_LIMIT_MS,
  FINISHED_MAX,
  backgroundCounts,
  canMoveToBackground,
  finishedTasks,
  flatten,
  foregroundCalls,
  formatElapsed,
  lineState,
  runningTree,
  taskFacts,
  type LineFacts,
} from './model';

let seq = 0;
function ev(
  kind: string,
  payload: Record<string, Value> = {},
  extra: Partial<SessionEvent> = {},
): SessionEvent {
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
    ...extra,
  };
}
const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);
const textOf = (html: string): string =>
  html
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

const task = (over: Partial<BackgroundTask> & { taskId: string }): BackgroundTask => ({
  toolUseId: null,
  kind: 'agent',
  title: over.taskId,
  subagentType: null,
  workflowName: null,
  prompt: null,
  model: null,
  runId: null,
  parentTaskId: null,
  depth: 1,
  background: true,
  ambient: false,
  status: 'running',
  summary: null,
  report: false,
  error: null,
  retry: null,
  usage: null,
  final: false,
  lastTool: null,
  startedAt: 1000,
  endedAt: null,
  ...over,
});

/** The chat's launch with W3-01a's flag, then a background agent and a background shell. */
function background(): SessionEvent[] {
  return [
    ev('processStarted', { pid: 1, perTaskStopAffordance: true }),
    ev('statusChanged', { state: 'idle' }),
    ev('userPrompt', { text: 'map the crates and start the dev server' }),
    ev('statusChanged', { state: 'working' }),
    ev('toolCallStarted', {
      toolUseId: 'task1',
      name: 'Agent',
      kind: 'task',
      input: { subagent_type: 'Explore', description: 'Map the crates', run_in_background: true },
    }),
    ev('subagentStarted', { toolUseId: 'task1', agentType: 'Explore', description: 'Map the crates' }),
    ev('taskStarted', {
      taskId: 'a5c2',
      runId: 'r1',
      toolUseId: 'task1',
      rootToolUseId: 'task1',
      depth: 1,
      kind: 'agent',
      subagentType: 'Explore',
      description: 'Map the crates',
      background: true,
      ambient: false,
    }),
    ev('toolCallFinished', {
      toolUseId: 'task1',
      result: { text: 'Async agent launched successfully.', truncated: false, bytes: 34 },
      background: { status: 'async_launched', taskId: 'a5c2' },
    }),
    ev('subagentBackgrounded', { toolUseId: 'task1', taskId: 'a5c2', via: 'launch' }),
    ev('toolCallStarted', {
      toolUseId: 'sh1',
      name: 'Bash',
      kind: 'bash',
      input: { command: 'npm run dev', run_in_background: true },
    }),
    ev('taskStarted', {
      taskId: 'bash_1',
      toolUseId: 'sh1',
      rootToolUseId: 'sh1',
      depth: 0,
      kind: 'shell',
      description: 'npm run dev',
      background: true,
      ambient: false,
    }),
    ev('toolCallFinished', {
      toolUseId: 'sh1',
      result: { text: 'Command running in background with ID: bash_1' },
    }),
    ev('backgroundTasksChanged', {
      tasks: [
        {
          taskId: 'a5c2',
          runId: 'r1',
          kind: 'agent',
          description: 'Map the crates',
          subagentType: 'Explore',
        },
        { taskId: 'bash_1', kind: 'shell', description: 'npm run dev' },
      ],
      ambient: 0,
    }),
    ev('turnCompleted', { durationMs: 900, usage: {} }),
    ev('statusChanged', { state: 'idle' }),
  ];
}

function runtime() {
  let handler: EventsHandler = () => {};
  const calls: string[] = [];
  const ok = <T>(data: T) => ({ status: 'ok', data }) as Result<T>;
  const output: TaskOutputView = {
    text: '> vite\n  ready in 312 ms\n',
    totalBytes: 24,
    truncated: false,
    source: 'file',
    cached: false,
  };
  const rt: Runtime = {
    ...notConnected,
    available: true,
    sessions: {
      ...notConnected.sessions,
      attachEvents: vi.fn(async (_id, _after, onEvents) => {
        handler = onEvents;
        return ok(true);
      }),
      interrupt: vi.fn(async () => {
        calls.push('interrupt');
        return ok(null);
      }),
      stop: vi.fn(async (_id, force) => {
        calls.push(force ? 'stop:force' : 'stop');
        return ok({ exited: true });
      }),
      stopTask: vi.fn(async (_id, taskId) => {
        calls.push(`stopTask:${taskId}`);
        return ok(null);
      }),
      taskOutput: vi.fn(async (_id, taskId, visible) => {
        calls.push(`taskOutput:${taskId}:${visible ? 'visible' : 'click'}`);
        return ok(output);
      }),
      background: vi.fn(async (_id, toolUseId) => {
        calls.push(`background:${toolUseId}`);
        return ok({ backgrounded: [toolUseId ?? ''] });
      }),
    },
    interactions: { open: vi.fn(async () => ({ status: 'ok', data: [] }) as never), answer: vi.fn() },
  };
  return { rt, calls, emit: (batch: SessionEvent[]) => handler(batch) };
}

async function opened(batch = background()) {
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

describe('the activity line (ux-audit P0-2)', () => {
  const base = (timeline: ChatTimeline, over: Partial<LineFacts> = {}): LineFacts => ({
    working: true,
    cards: [],
    items: timeline.items,
    turnStartedAt: timeline.turnStartedAt,
    turnOutput: timeline.turnOutput,
    retrying: null,
    queued: 0,
    ...over,
  });

  it('says what runs, highest precedence first', () => {
    const timeline = new ChatTimeline((run) => run());
    timeline.apply(events(ev('userPrompt', { text: 'go' })));
    expect(lineState(base(timeline, { working: false }))).toBeNull();
    expect(lineState(base(timeline))).toMatchObject({ kind: 'working' });
    expect(lineState(base(timeline, { queued: 1 }))).toMatchObject({ kind: 'queued', count: 1 });
    expect(
      lineState(base(timeline, { queued: 1, retrying: { attempt: 2, maxRetries: 10, at: 5 } })),
    ).toMatchObject({
      kind: 'retrying',
      attempt: 2,
      max: 10,
      at: 5,
    });
    timeline.apply(events(ev('compactionStarted', { trigger: 'auto' })));
    expect(lineState(base(timeline, { queued: 1 }))).toMatchObject({ kind: 'compacting' });
    timeline.apply(events(ev('compactionFinished', { trigger: 'auto' })));
    expect(lineState(base(timeline))).toMatchObject({ kind: 'working' });
    timeline.apply(
      events(ev('agentTextDelta', { messageId: 'm1', blockIndex: 0, delta: 'Hel' }, { seq: 0 })),
    );
    timeline.flush();
    expect(lineState(base(timeline, { turnOutput: 840 }))).toMatchObject({ kind: 'writing', tokens: 840 });
    timeline.apply(
      events(
        ev(
          'agentThinkingProgress',
          { messageId: 'm2', blockIndex: 0, estimatedTokens: 2300, started: true },
          { seq: 0 },
        ),
      ),
    );
    expect(lineState(base(timeline))).toMatchObject({ kind: 'thinking', tokens: 2300 });
    timeline.apply(
      events(
        ev('toolCallStarted', {
          toolUseId: 'ag',
          name: 'Agent',
          kind: 'task',
          input: { subagent_type: 'Explore' },
        }),
        ev('subagentStarted', { toolUseId: 'ag', agentType: 'Explore', description: 'Find it' }),
      ),
    );
    expect(lineState(base(timeline))).toMatchObject({ kind: 'agent', item: { agentType: 'Explore' } });
    timeline.apply(
      events(
        ev('toolCallStarted', {
          toolUseId: 'b1',
          name: 'Bash',
          kind: 'bash',
          input: { command: 'cargo test' },
        }),
      ),
    );
    expect(lineState(base(timeline))).toMatchObject({ kind: 'tool', item: { key: 'b1' } });
    expect(lineState(base(timeline, { cards: [{ requestId: 'c1', tool: 'Bash' }] }))).toMatchObject({
      kind: 'waiting',
      tool: 'Bash',
      requestId: 'c1',
    });
  });

  it('renders the facts: the command and its seconds, a background count that opens the tab', async () => {
    const { session, emit } = await opened();
    emit([
      ev('userPrompt', { text: 'test it' }),
      ev('statusChanged', { state: 'working' }),
      ev(
        'toolCallStarted',
        { toolUseId: 'b2', name: 'Bash', kind: 'bash', input: { command: 'cargo test' } },
        { ts: Date.now() - 41_000 },
      ),
    ]);
    const html = render(ActivityLine, { props: { session, cwd: null } }).body;
    expect(textOf(html)).toContain('Running cargo test · 41s');
    // Counts from the CLI's live set, never from start and end pairs (brief §8.5).
    expect(textOf(html)).toContain('1 agent · 1 command');
    expect(html).toContain('data-activity-counts');
    // A foreground Bash call after 2 s can move to the background.
    expect(html).toContain('data-run-in-background');
    expect(canMoveToBackground(1000, 2999)).toBe(false);
    expect(canMoveToBackground(1000, 3000)).toBe(true);
  });
});

describe('the Activity tab (W3-01a)', () => {
  it('builds the Running tree from parentTaskId; orphans and cycles become roots', () => {
    const tree = runningTree([
      task({ taskId: 'p', startedAt: 1 }),
      task({ taskId: 'c1', parentTaskId: 'p', startedAt: 2 }),
      task({ taskId: 'g', parentTaskId: 'c1', startedAt: 3 }),
      task({ taskId: 'c2', parentTaskId: 'p', startedAt: 4 }),
      task({ taskId: 'orphan', parentTaskId: 'gone', startedAt: 5 }),
      task({ taskId: 'x', parentTaskId: 'y', startedAt: 6 }),
      task({ taskId: 'y', parentTaskId: 'x', startedAt: 7 }),
      task({ taskId: 'done', status: 'completed', startedAt: 8 }),
      task({ taskId: 'watch', ambient: true, startedAt: 9 }),
    ]);
    const rows = flatten(tree).map((n) => [n.task.taskId, n.level, n.descendants]);
    expect(rows).toEqual([
      ['p', 0, 3],
      ['c1', 1, 1],
      ['g', 2, 0],
      ['c2', 1, 0],
      ['orphan', 0, 0],
      ['x', 0, 1],
      ['y', 1, 0],
    ]);
  });

  it('keeps the last 50 finished tasks, newest first; counts the live set and the schedule', () => {
    const ended = Array.from({ length: 60 }, (_, i) =>
      task({ taskId: `t${i}`, status: 'completed', endedAt: 1000 + i }),
    );
    const finished = finishedTasks([...ended, task({ taskId: 'live' })]);
    expect(finished).toHaveLength(FINISHED_MAX);
    expect(finished[0]?.taskId).toBe('t59');
    expect(
      backgroundCounts(
        [
          {
            taskId: 'a',
            runId: null,
            kind: 'agent',
            description: '',
            subagentType: null,
            parentTaskId: null,
          },
          { taskId: 'b', runId: null, kind: 'agent', description: '', subagentType: null, parentTaskId: 'a' },
          {
            taskId: 'c',
            runId: null,
            kind: 'shell',
            description: '',
            subagentType: null,
            parentTaskId: null,
          },
        ],
        [
          {
            id: 'wakeup:w',
            source: 'wakeup',
            toolUseId: null,
            humanSchedule: null,
            recurring: false,
            nextFireAt: 1,
            expiresAt: 2,
          },
        ],
      ),
    ).toEqual([
      { kind: 'agent', count: 2 },
      { kind: 'shell', count: 1 },
      { kind: 'scheduled', count: 1 },
    ]);
  });

  it('shows a shell its 30-minute limit and the elapsed time as a clock', () => {
    const shell = task({ taskId: 'bash_1', kind: 'shell', startedAt: 10_000 });
    expect(taskFacts(shell, 70_000)).toMatchObject({
      elapsedMs: 60_000,
      stopsAt: 10_000 + BACKGROUND_LIMIT_MS,
    });
    expect(taskFacts({ ...shell, background: false }, 70_000).stopsAt).toBeNull();
    const agent = task({ taskId: 'a', usage: { tokens: 31_000, toolUses: 14, durationMs: 102_000 } });
    expect(taskFacts(agent, 2000)).toMatchObject({ tools: 14, tokens: 31_000, elapsedMs: 102_000 });
    expect([formatElapsed(41_000), formatElapsed(102_000), formatElapsed(3_723_000)]).toEqual([
      '41s',
      '1:42',
      '1:02:03',
    ]);
  });

  it('lists a background agent and a background shell with live counts', async () => {
    const { session, emit } = await opened();
    emit([
      ev(
        'taskProgress',
        { taskId: 'a5c2', usage: { tokens: 9100, toolUses: 3, durationMs: 31_000 }, lastTool: 'Read' },
        { seq: 0 },
      ),
    ]);
    const html = render(ActivityTab, { props: { session, cwd: null } }).body;
    const text = textOf(html);
    expect(text).toContain('1 agent · 1 command');
    expect(text).toContain('Agent Explore Map the crates');
    // The elapsed time counts from the task's start (a minute ago here).
    expect(text).toMatch(/3 tools · 9\.1k tokens · \d+s · last: Read/u);
    expect(text).toContain('last: Read');
    expect(text).toContain('Command npm run dev');
    expect(text).toMatch(/stops \d{1,2}:\d{2}/u);
    expect(html).toContain('data-task-output-toggle');
    expect(html).toContain('data-activity-stop-all');
    // The next progress frame changes the counts in place.
    emit([
      ev(
        'taskProgress',
        { taskId: 'a5c2', usage: { tokens: 12_400, toolUses: 5, durationMs: 40_000 } },
        { seq: 0 },
      ),
    ]);
    expect(textOf(render(ActivityTab, { props: { session, cwd: null } }).body)).toContain(
      '5 tools · 12k tokens',
    );
  });

  it('nests a child agent under its parent', async () => {
    const { session, emit } = await opened();
    emit([
      ev('taskStarted', {
        taskId: 'b7d1',
        parentTaskId: 'a5c2',
        depth: 2,
        kind: 'agent',
        subagentType: 'Explore',
        description: 'Read the manifests',
        background: true,
      }),
    ]);
    const html = render(ActivityTab, { props: { session, cwd: null } }).body;
    expect(html).toMatch(/data-task-row="b7d1"[^>]*data-level="1"/u);
    expect(flatten(runningTree(session.parts.activity.tasks.values())).map((n) => n.task.taskId)).toEqual([
      'a5c2',
      'b7d1',
      'bash_1',
    ]);
  });

  it('a scheduled wakeup and a finished agent show in their sections', async () => {
    const { session, emit } = await opened();
    emit([
      ev('scheduleChanged', {
        jobs: [
          {
            id: 'wakeup:w1',
            source: 'wakeup',
            nextFireAt: Date.now() + 9 * 60_000,
            expiresAt: Date.now() + 14 * 60_000,
          },
        ],
        reason: 'scheduled',
      }),
      ev('taskEnded', {
        taskId: 'a5c2',
        toolUseId: 'task1',
        status: 'completed',
        summary: 'Agent "Map the crates" completed',
        usage: { tokens: 18_400, toolUses: 6, durationMs: 41_000 },
      }),
    ]);
    const text = textOf(render(ActivityTab, { props: { session, cwd: null } }).body);
    // W3-01c: the row's name, "Ask to cancel" while the chat runs, then when it fires.
    expect(text).toMatch(/Scheduled Wakeup (Ask to cancel )?at \d{1,2}:\d{2}/u);
    expect(text).toContain('Finished (1)');
    expect(text).toContain('Done · 6 tools · 18k tokens · 41s');
  });
});

describe('Stop (W3-01a)', () => {
  it('an agent row asks first and writes stop_task only on its Stop; a shell stops on the click', async () => {
    const { store, session, calls } = await opened();
    expect(calls).toEqual([]);
    expect(await store.activity.stopFromRow(session, 'a5c2')).toBe('asked');
    expect(session.parts.activity.rowConfirm).toBe('a5c2');
    expect(calls).toEqual([]);
    // The question names what it stops; Cancel writes nothing.
    const html = render(ActivityTab, { props: { session, cwd: null } }).body;
    expect(textOf(html)).toContain('Stop this agent? What it did so far stays in the chat.');
    store.activity.cancelRowStop(session);
    expect(calls).toEqual([]);
    // A confirm without the question (a stale click) asks again instead of stopping.
    expect(await store.activity.stopFromRow(session, 'a5c2', true)).toBe('asked');
    expect(await store.activity.stopFromRow(session, 'a5c2', true)).toBe('sent');
    expect(calls).toEqual(['stopTask:a5c2']);
    expect(await store.activity.stopFromRow(session, 'bash_1')).toBe('sent');
    expect(calls).toEqual(['stopTask:a5c2', 'stopTask:bash_1']);
    expect(await store.activity.stopFromRow(session, 'nope')).toBe('refused');
    expect(calls).toHaveLength(2);
  });

  it('says "Stopping…" until the end of the task, never "Stopped" from the answer (F10)', async () => {
    const { store, session, emit } = await opened();
    const activity = session.parts.activity;
    const tab = () => textOf(render(ActivityTab, { props: { session, cwd: null } }).body);
    expect(await store.activity.stopFromRow(session, 'bash_1')).toBe('sent');
    expect(activity.tasks.get('bash_1')?.status).toBe('running');
    expect(tab()).toContain('Stopping…');
    expect(tab()).not.toContain('Stopped');
    // The live set loses it first (or a `killed` update comes): still not its end.
    emit([
      ev('taskUpdated', { taskId: 'bash_1', status: 'killed' }),
      ev('backgroundTasksChanged', { tasks: [{ taskId: 'a5c2', kind: 'agent' }], ambient: 0 }),
    ]);
    expect(activity.tasks.get('bash_1')?.status).toBe('running');
    expect(tab()).not.toContain('Stopped');
    emit([ev('taskEnded', { taskId: 'bash_1', status: 'stopped', summary: 'npm run dev' })]);
    expect(activity.stopping).toEqual([]);
    expect(tab()).toContain('Stopped');
  });

  it('a Stop without an end gives up: "Ended" off the live set, else the Stop is offered again', async () => {
    vi.useFakeTimers();
    try {
      const { store, session, emit } = await opened();
      const activity = session.parts.activity;
      await store.activity.stopTask(session, 'a5c2');
      await store.activity.stopTask(session, 'bash_1');
      emit([ev('backgroundTasksChanged', { tasks: [{ taskId: 'a5c2', kind: 'agent' }], ambient: 0 })]);
      vi.advanceTimersByTime(STOP_CONFIRM_MS + 1);
      expect(activity.stopping).toEqual([]);
      expect(activity.tasks.get('bash_1')?.status).toBe('ended');
      expect(activity.tasks.get('a5c2')?.status).toBe('running');
      expect(activity.stopError?.code).toBe('stopUnconfirmed');
      // A task the user did not stop, lost from the set without its end.
      emit([ev('backgroundTasksChanged', { tasks: [], ambient: 0 })]);
      expect(activity.tasks.get('a5c2')?.status).toBe('ended');
      // Its end, when it comes after all, says how.
      emit([ev('taskEnded', { taskId: 'a5c2', status: 'completed' })]);
      expect(activity.tasks.get('a5c2')?.status).toBe('completed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('Esc leaves background agents running and shows the note; its Stop all asks with the list', async () => {
    const { store, session, calls, emit } = await opened();
    emit([ev('userPrompt', { text: 'and explain it' }), ev('statusChanged', { state: 'working' })]);
    expect(session.parts.activity.perTaskStop).toBe(true);
    // No confirm: the interrupt spares the background tasks (L4).
    expect(await store.interrupt('s1')).toBe(true);
    expect(calls).toEqual(['interrupt']);
    expect(session.parts.activity.confirm).toBeNull();
    expect(session.parts.activity.backgroundRunning.map((t) => t.taskId)).toEqual(['a5c2', 'bash_1']);
    expect(session.parts.activity.kept).not.toBeNull();
    emit([
      ev('turnFailed', { subtype: 'error_during_execution', interrupted: true }),
      ev('statusChanged', { state: 'idle' }),
    ]);
    const note = textOf(render(KeptNote, { props: { session } }).body);
    expect(note).toContain('2 background tasks keep running');
    expect(note).toContain('Stop all');
    // Stop all opens the confirm with the list; nothing is written until its Stop all.
    expect(store.stopAll('s1', 'chat')).toBe(true);
    expect(session.parts.activity.confirm).toMatchObject({ action: 'tasks', place: 'chat' });
    const confirm = textOf(render(StopConfirm, { props: { session } }).body);
    expect(confirm).toContain('Stop 2 background tasks?');
    expect(confirm).toContain('Map the crates');
    expect(confirm).toContain('npm run dev');
    expect(calls).toEqual(['interrupt']);
    expect(await store.confirmStop('s1')).toBe(true);
    expect(calls).toEqual(['interrupt', 'stopTask:a5c2', 'stopTask:bash_1']);
    expect(session.parts.activity.kept).toBeNull();
  });

  it('the Activity tab Stop all asks in the panel; a new message drops the note', async () => {
    const { store, session, calls, emit } = await opened();
    expect(store.stopAll('s1', 'panel')).toBe(true);
    expect(textOf(render(StopConfirm, { props: { session } }).body)).toBe('');
    expect(textOf(render(StopConfirm, { props: { session, place: 'panel' } }).body)).toContain(
      'Stop 2 background tasks?',
    );
    store.cancelStop('s1');
    expect(calls).toEqual([]);
    session.parts.activity.kept = { ts: 1 };
    emit([ev('userPrompt', { text: 'next' })]);
    expect(session.parts.activity.kept).toBeNull();
  });

  it('Stop chat lists what ends and offers End process', async () => {
    const { store, session, calls, emit } = await opened();
    emit([
      ev('scheduleChanged', {
        jobs: [{ id: 'wakeup:w', source: 'wakeup', nextFireAt: Date.now() + 60_000 }],
        reason: 'scheduled',
      }),
    ]);
    expect(await store.stop('s1')).toBe(false);
    expect(calls).toEqual([]);
    const html = render(StopConfirm, { props: { session } }).body;
    const text = textOf(html);
    expect(text).toContain('Map the crates');
    expect(text).toContain('npm run dev');
    expect(text).toContain('Wakeup');
    expect(text).toContain('End process');
    expect(html).toContain('data-end-now');
    expect(await store.confirmStop('s1', true)).toBe(true);
    expect(calls).toEqual(['stop:force']);
  });
});

describe('the output tail (D1 (a), ADR 0009)', () => {
  it('reads on the click, refreshes only while open, and Run in background is a click', async () => {
    const { store, session, calls, emit } = await opened();
    await store.activity.openOutput(session, 'bash_1');
    expect(calls).toEqual(['taskOutput:bash_1:click']);
    expect(session.parts.activity.outputs.get('bash_1')?.view?.text).toContain('ready in 312 ms');
    await store.activity.refreshOutput(session, 'bash_1');
    expect(calls).toEqual(['taskOutput:bash_1:click', 'taskOutput:bash_1:visible']);
    store.activity.closeOutput(session, 'bash_1');
    await store.activity.refreshOutput(session, 'bash_1');
    expect(calls).toHaveLength(2);
    // A foreground Bash call of the running turn: listed with "Run in background".
    emit([
      ev('userPrompt', { text: 'build' }),
      ev('statusChanged', { state: 'working' }),
      ev(
        'toolCallStarted',
        { toolUseId: 'b9', name: 'Bash', kind: 'bash', input: { command: 'cargo build' } },
        { ts: Date.now() - 5000 },
      ),
    ]);
    const tasks = session.parts.activity.tasks.values();
    expect(foregroundCalls(session.timeline.items, tasks).map((c) => c.toolUseId)).toEqual(['b9']);
    expect(await store.activity.moveToBackground(session, 'b9')).toBe(true);
    expect(calls.at(-1)).toBe('background:b9');
  });
});

describe('turns the CLI started are labelled from their origin (G13)', () => {
  it('names a task notification, a scheduled fire, another session; not the user', () => {
    const label = (origin: Value) => {
      const timeline = new ChatTimeline((run) => run());
      timeline.apply(events(ev('turnCompleted', { durationMs: 2900, usage: { output: 120 }, origin })));
      const turn = timeline.items.at(-1) as TurnItem;
      return textOf(render(TurnFooter, { props: { item: turn } }).body);
    };
    expect(label({ kind: 'task-notification', runId: 'r-unknown' })).toContain(
      'After a background task finished',
    );
    expect(label({ kind: 'scheduled-trigger' })).toContain('Started by a scheduled run');
    // F2: what the turn's lifecycle frame named (V1: the result itself has no origin).
    expect(label({ kind: 'wakeup' })).toContain('Started by a wakeup');
    expect(label({ kind: 'cron' })).toContain('Started by a scheduled job');
    expect(label({ kind: 'peer' })).toContain('From another session');
    expect(label({ kind: 'channel' })).toContain('From a channel');
    expect(label({ kind: 'human' })).not.toMatch(/After|Started by|From /u);
    expect(label(null)).toBe('2.9s · 0 in · 120 out');
  });
});
