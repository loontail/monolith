// W2-10: background work in the UI (docs/design/activity.md). The task events reach the
// activity sub-store; Esc and Stop confirm what ends and write nothing until "Stop all";
// a background agent's block has a Stop; the "finishing background work" refusal has a
// Stop behind the same confirm; the held and evicted notes render as notices with the
// approvals sentence; the settle rule keeps a moved agent running.
import { describe, expect, it, vi } from 'vitest';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { Result, SessionEvent } from '$lib/runtime/types';
import { refusalOf } from '$lib/sessions/state';
import { PER_TASK_STOP_AFFORDANCE } from '$lib/stores/activity.svelte';
import { SessionsStore } from '$lib/stores/sessions.svelte';
import { chatEvent, type ChatEvent } from './events';
import { ChatTimeline, SubagentItem } from './timeline.svelte';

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

const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);

const placeholder = { text: 'Async agent launched successfully.', truncated: false, bytes: 34 };

/** A background agent's launch as W2-10's runtime reports it. */
function launched(): SessionEvent[] {
  return [
    ev('processStarted', { pid: 1 }),
    ev('statusChanged', { state: 'idle' }),
    ev('userPrompt', { text: 'map the crates' }),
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
      description: 'Map the crates',
      background: true,
      ambient: false,
    }),
    ev('backgroundTasksChanged', {
      tasks: [{ taskId: 'a5c2', runId: 'r1', kind: 'agent', description: 'Map the crates' }],
      ambient: 0,
    }),
    ev('toolCallFinished', {
      toolUseId: 'task1',
      result: placeholder,
      background: { status: 'async_launched', taskId: 'a5c2' },
    }),
    ev('subagentBackgrounded', { toolUseId: 'task1', taskId: 'a5c2', via: 'launch' }),
    ev('turnCompleted', { durationMs: 900, usage: {} }),
    ev('statusChanged', { state: 'idle' }),
  ];
}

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
    },
    interactions: { open: vi.fn(async () => ({ status: 'ok', data: [] }) as never), answer: vi.fn() },
  };
  return { rt, calls, emit: (batch: SessionEvent[]) => handler(batch) };
}
const hooks = () => ({ reloadSessions: vi.fn(async () => {}), patchSession: vi.fn(), projectOf: () => 'p1' });

async function opened() {
  const r = runtime();
  const store = new SessionsStore(
    () => r.rt,
    hooks(),
    (run) => run(),
  );
  await store.open('s1');
  r.emit(launched());
  const session = store.get('s1');
  if (!session) throw new Error('the chat did not open');
  return { ...r, store, session };
}

describe('task events (W2-10)', () => {
  it('reads every task frame tolerantly', () => {
    const [started, updated, progress, set, moved, heartbeat, schedule, state, bad] = events(
      ev('taskStarted', { taskId: 'a1', kind: 'shell', parentTaskId: 'p', depth: 2, background: true }),
      ev('taskUpdated', { taskId: 'a1', status: 'paused', background: true }),
      ev('taskProgress', {
        taskId: 'a1',
        usage: { tokens: 900, toolUses: 3, durationMs: 4100 },
        lastTool: 'Grep',
      }),
      ev('backgroundTasksChanged', { tasks: [{ taskId: 'a1', kind: 'nonsense' }, { nope: 1 }], ambient: 2 }),
      ev('subagentBackgrounded', { toolUseId: 't1', taskId: 'a1', via: 'moved' }),
      ev('toolProgress', { toolUseId: 't1', elapsedS: 30, retry: { attempt: 2, maxRetries: 10 } }),
      ev('scheduleChanged', {
        jobs: [{ id: 'wakeup:w', source: 'wakeup', nextFireAt: 5 }, {}],
        reason: 'scheduled',
      }),
      ev('sessionStateChanged', { state: 'requiresAction' }),
      ev('taskStarted', {}),
    );
    expect(started).toMatchObject({ type: 'taskStarted', kind: 'shell', parentTaskId: 'p', depth: 2 });
    expect(updated).toMatchObject({ type: 'taskUpdated', status: 'paused', background: true });
    expect(progress).toMatchObject({
      usage: { tokens: 900, toolUses: 3, durationMs: 4100 },
      lastTool: 'Grep',
    });
    expect(set).toMatchObject({
      type: 'backgroundTasks',
      tasks: [{ taskId: 'a1', kind: 'other' }],
      ambient: 2,
    });
    expect(moved).toMatchObject({ type: 'subagentBackgrounded', toolUseId: 't1' });
    expect(heartbeat).toMatchObject({ type: 'toolProgress', elapsedS: 30, retry: { attempt: 2 } });
    expect(schedule).toMatchObject({
      type: 'schedule',
      jobs: [{ id: 'wakeup:w', source: 'wakeup', nextFireAt: 5 }],
    });
    expect(state).toMatchObject({ type: 'cliState', state: 'requiresAction' });
    expect(bad).toBeUndefined();
  });

  it('keeps the tasks, their progress, the live set, the schedule and the end', async () => {
    const { emit, session } = await opened();
    const activity = session.parts.activity;
    expect(activity.backgroundRunning).toMatchObject([
      { taskId: 'a5c2', kind: 'agent', toolUseId: 'task1', runId: 'r1' },
    ]);
    expect(activity.live).toEqual({ ids: ['a5c2'], ambient: 0 });
    emit([
      ev('taskProgress', {
        taskId: 'a5c2',
        usage: { tokens: 1200, toolUses: 4, durationMs: 9000 },
        lastTool: 'Read',
      }),
    ]);
    expect(activity.tasks.get('a5c2')).toMatchObject({ usage: { tokens: 1200 }, lastTool: 'Read' });
    emit([
      ev('scheduleChanged', {
        jobs: [{ id: 'cron:c1', source: 'cron', humanSchedule: 'every 5 minutes', recurring: true }],
        reason: 'scheduled',
      }),
    ]);
    expect(activity.schedule).toMatchObject([{ id: 'cron:c1', humanSchedule: 'every 5 minutes' }]);
    emit([ev('taskEnded', { taskId: 'a5c2', toolUseId: 'task1', status: 'failed', summary: 'boom' })]);
    expect(activity.backgroundRunning).toEqual([]);
    expect(activity.tasks.get('a5c2')).toMatchObject({ status: 'failed', summary: 'boom' });
    // The process ended: the set and the schedule are gone.
    emit([ev('processExited', { exitCode: 0, stopRequested: true })]);
    expect(activity.schedule).toEqual([]);
    expect(activity.live.ids).toEqual([]);
  });
});

describe('Esc and Stop confirm what ends (W2-10, P0 gap 3)', () => {
  it('Esc with a background agent opens the confirm and writes nothing until Stop all', async () => {
    const { store, session, calls, emit } = await opened();
    // W3-01a turned `perTaskStopAffordance` on; a process that did not declare it (its
    // `processStarted` says so) still ends background agents on an interrupt, so Esc asks.
    expect(PER_TASK_STOP_AFFORDANCE).toBe(true);
    expect(session.parts.activity.perTaskStop).toBe(true);
    emit([ev('processStarted', { pid: 2, perTaskStopAffordance: false })]);
    expect(session.parts.activity.perTaskStop).toBe(false);
    emit([ev('userPrompt', { text: 'again' }), ev('statusChanged', { state: 'working' })]);
    expect(session.working).toBe(true);
    expect(await store.interrupt('s1')).toBe(false);
    expect(calls).toEqual([]);
    expect(session.parts.activity.confirm).toMatchObject({
      action: 'interrupt',
      tasks: [{ taskId: 'a5c2', title: 'Map the crates' }],
    });
    // Cancel: nothing written.
    store.cancelStop('s1');
    expect(session.parts.activity.confirm).toBeNull();
    expect(calls).toEqual([]);
    // Stop all: each listed task's Stop, then the interrupt, on the same click.
    await store.interrupt('s1');
    expect(await store.confirmStop('s1')).toBe(true);
    expect(calls).toEqual(['stopTask:a5c2', 'interrupt']);
    expect(session.parts.activity.confirm).toBeNull();
  });

  it('without background work Esc interrupts at once', async () => {
    const r = runtime();
    const store = new SessionsStore(
      () => r.rt,
      hooks(),
      (run) => run(),
    );
    await store.open('s1');
    r.emit([
      ev('processStarted', {}),
      ev('userPrompt', { text: 'x' }),
      ev('statusChanged', { state: 'working' }),
    ]);
    expect(await store.interrupt('s1')).toBe(true);
    expect(r.calls).toEqual(['interrupt']);
  });

  it('the chat Stop lists the tasks, the jobs and the watchers; Stop all ends the process', async () => {
    const { store, session, calls, emit } = await opened();
    emit([
      ev('backgroundTasksChanged', { tasks: [{ taskId: 'a5c2', kind: 'agent' }], ambient: 1 }),
      ev('scheduleChanged', {
        jobs: [{ id: 'wakeup:w', source: 'wakeup', nextFireAt: 5 }],
        reason: 'scheduled',
      }),
    ]);
    expect(await store.stop('s1')).toBe(false);
    expect(calls).toEqual([]);
    const confirm = session.parts.activity.confirm;
    if (!confirm) throw new Error('no confirm');
    expect(confirm.action).toBe('stop');
    expect(confirm.tasks).toHaveLength(1);
    expect(confirm.jobs).toHaveLength(1);
    expect(confirm.watchers).toBe(1);
    await store.confirmStop('s1');
    expect(calls).toEqual(['stop']);
  });

  it('the backgroundWork refusal has a Stop that ends the process on the click', async () => {
    const refusal = refusalOf({ kind: 'refused', code: 'backgroundWork', message: 'finishing' });
    expect(refusal).toMatchObject({
      kind: 'backgroundWork',
      action: 'stop',
      text: 'refusal.backgroundWork',
    });
    const { store, session, calls } = await opened();
    session.refusal = { kind: 'refused', code: 'backgroundWork', message: 'finishing' };
    expect(await store.endBackgroundWork('s1')).toBe(true);
    expect(calls).toEqual(['stop:force']);
    expect(session.refusal).toBeNull();
  });

  it('Stop of the chat (Ctrl+.) ends the turn, else the agents that run on, never other work', async () => {
    const { store, session, calls, emit } = await opened();
    emit([
      ev('backgroundTasksChanged', {
        tasks: [
          { taskId: 'a5c2', runId: 'r1', kind: 'agent', description: 'Map the crates' },
          { taskId: 'b1', runId: 'r2', kind: 'shell', description: 'npm run dev' },
        ],
        ambient: 0,
      }),
      ev('taskStarted', { taskId: 'b1', runId: 'r2', kind: 'shell', background: true, description: 'dev' }),
    ]);
    // Nothing runs in the turn: the agent stops, the command goes on.
    expect(await store.stopWork('s1')).toBe(true);
    expect(calls).toEqual(['stopTask:a5c2']);
    // A turn runs: it is interrupted, and the agents are spared.
    calls.length = 0;
    emit([ev('userPrompt', { text: 'again' }), ev('statusChanged', { state: 'working' })]);
    expect(session.working).toBe(true);
    expect(await store.stopWork('s1')).toBe(true);
    expect(calls).toEqual(['interrupt']);
  });

  it('a Stop waits for what it stopped: once the turn ended, Stop stops the agents that run on', async () => {
    const { store, session, calls, emit } = await opened();
    emit([ev('userPrompt', { text: 'again' }), ev('statusChanged', { state: 'working' })]);
    expect(await store.stopWork('s1')).toBe(true);
    expect(calls).toEqual(['interrupt']);
    expect(session.parts.view.stopAt).toMatchObject({ what: 'turn' });
    // Pressed again while the turn runs: nothing goes out (the button waits, then says "Stop now").
    expect(await store.stopWork('s1')).toBe(false);
    expect(calls).toEqual(['interrupt']);
    // The turn ended and its agent runs on: the next Stop is a new one, and stops the agent.
    emit([ev('turnCompleted', { durationMs: 10, usage: {} }), ev('statusChanged', { state: 'idle' })]);
    expect(session.parts.view.stopAt).toBeNull();
    expect(await store.stopWork('s1')).toBe(true);
    expect(calls).toEqual(['interrupt', 'stopTask:a5c2']);
    expect(session.parts.view.stopAt).toMatchObject({ what: 'agents' });
  });

  it('a Stop that opens the question, or that the CLI refuses, leaves Stop as it was', async () => {
    const { store, session, calls, emit } = await opened();
    emit([ev('processStarted', { pid: 2, perTaskStopAffordance: false })]);
    emit([ev('userPrompt', { text: 'again' }), ev('statusChanged', { state: 'working' })]);
    expect(await store.stopWork('s1')).toBe(false);
    expect(session.parts.activity.confirm).toMatchObject({ action: 'interrupt' });
    expect(session.parts.view.stopAt).toBeNull();
    // Cancel: Stop asks again on the next press.
    store.cancelStop('s1');
    expect(await store.stopWork('s1')).toBe(false);
    expect(session.parts.activity.confirm).not.toBeNull();
    expect(calls).toEqual([]);
    // Stop all takes it: the Stop waits for the turn's end.
    expect(await store.confirmStop('s1')).toBe(true);
    expect(calls).toEqual(['stopTask:a5c2', 'interrupt']);
    expect(session.parts.view.stopAt).toMatchObject({ what: 'turn' });

    const other = await opened();
    vi.mocked(other.rt.sessions.interrupt).mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'notRunning', message: 'no turn' },
    });
    other.emit([ev('userPrompt', { text: 'again' }), ev('statusChanged', { state: 'working' })]);
    expect(await other.store.stopWork('s1')).toBe(false);
    expect(other.session.parts.view.stopAt).toBeNull();
    // The next press is a Stop again, never "Stop now".
    expect(await other.store.stopWork('s1')).toBe(true);
    expect(other.calls).toEqual(['interrupt']);
  });

  it('a Stop the CLI does not answer stays pressed, so the next press ends its process', async () => {
    const { store, session, rt, calls, emit } = await opened();
    vi.mocked(rt.sessions.interrupt).mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'interruptUnanswered', message: 'no response' },
    });
    emit([ev('userPrompt', { text: 'again' }), ev('statusChanged', { state: 'working' })]);
    expect(await store.stopWork('s1')).toBe(false);
    // The CLI may hang: the button keeps the press and offers "Stop now".
    expect(session.parts.view.stopAt).toMatchObject({ what: 'turn' });
    expect(await store.stopWork('s1')).toBe(false);
    expect(await store.stopNow('s1')).toBe(true);
    expect(calls).toEqual(['stop:force']);
    expect(session.parts.view.stopAt).toBeNull();
  });

  it('a background agent block can be stopped on the click', async () => {
    const { store, session, calls, emit } = await opened();
    const owner = store.taskOwner('a5c2', 'task1');
    expect(owner?.id).toBe('s1');
    expect(await store.stopTask('s1', 'a5c2')).toBe(true);
    expect(calls).toEqual(['stopTask:a5c2']);
    expect(session.parts.activity.stopping).toEqual(['a5c2']);
    emit([ev('taskEnded', { taskId: 'a5c2', toolUseId: 'task1', status: 'stopped' })]);
    expect(session.parts.activity.stopping).toEqual([]);
    expect(session.parts.activity.tasks.get('a5c2')?.status).toBe('stopped');
  });
});

describe('notes and the settle rule (W2-10)', () => {
  it('a held chat and an evicted chat show notes; the eviction note carries the approvals sentence', () => {
    const [held, evicted, unnamed] = events(
      ev('idleCeilingHeld', { reasons: ['schedule', 'background'], until: 5 }),
      ev('chatEvicted', { forSessionId: 's2', forTitle: 'Fix the build', message: 'x' }),
      ev('chatEvicted', { forSessionId: 's2', forTitle: null }),
    );
    expect(held).toMatchObject({
      type: 'notice',
      code: 'idleCeilingHeld',
      message: 'A loop is scheduled: this chat stays open past its idle time.',
    });
    expect(evicted).toMatchObject({ type: 'notice', code: 'chatEvicted' });
    expect((evicted as { message: string }).message).toBe(
      'Closed to make room for “Fix the build”. Approvals you gave in this chat will be asked again.',
    );
    expect((unnamed as { message: string }).message).toContain(
      'Approvals you gave in this chat will be asked again.',
    );
    // They render as notice rows in the timeline (no other account is named, C5).
    const timeline = new ChatTimeline((run) => run());
    timeline.apply(events(ev('chatEvicted', { forTitle: 'Fix the build' })));
    expect(timeline.items.at(-1)).toMatchObject({
      kind: 'notice',
      text: expect.stringContaining('asked again'),
    });
  });

  it('a subagent moved to the background runs on past its result and the turn end', () => {
    const timeline = new ChatTimeline((run) => run());
    timeline.apply(
      events(
        ev('userPrompt', { text: 'plan it' }),
        ev('toolCallStarted', {
          toolUseId: 'f1',
          name: 'Agent',
          kind: 'task',
          input: { subagent_type: 'Plan' },
        }),
        ev('subagentStarted', { toolUseId: 'f1', agentType: 'Plan', description: 'Plan it' }),
        ev('subagentBackgrounded', { toolUseId: 'f1', taskId: 'a9', via: 'moved' }),
        ev('toolCallFinished', {
          toolUseId: 'f1',
          result: placeholder,
          background: { status: 'moved', taskId: 'a9' },
        }),
        ev('turnCompleted', { durationMs: 1, usage: {} }),
      ),
    );
    const sub = timeline.get('f1') as SubagentItem;
    expect(sub).toMatchObject({ phase: 'running', background: true, taskId: 'a9' });
    timeline.apply(events(ev('taskEnded', { taskId: 'a9', status: 'completed', summary: 'ok' })));
    expect(sub).toMatchObject({ phase: 'done', taskStatus: 'completed' });
  });
});
