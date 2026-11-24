// W2-13: background subagents (CU-05 = BT-13; bugs-chatui.md, inverted). An Agent call that
// only launched its subagent in the background keeps the block running through the turn's
// end; its task's end closes it with its status.
import { describe, expect, it, vi } from 'vitest';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { Result, SessionEvent } from '$lib/runtime/types';
import { SessionsStore } from '$lib/stores/sessions.svelte';
import { chatEvent, type ChatEvent } from './events';
import { ChatTimeline, SubagentItem, ToolItem } from './timeline.svelte';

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

/** A prompt, an Agent call launched in the background, a running Bash, the turn's end. */
function launched(): SessionEvent[] {
  return [
    ev('userPrompt', { text: 'map the crates' }),
    ev('toolCallStarted', {
      toolUseId: 'task1',
      name: 'Agent',
      kind: 'task',
      input: { subagent_type: 'Explore', description: 'Map the crates', run_in_background: true },
    }),
    ev('subagentStarted', { toolUseId: 'task1', agentType: 'Explore', description: 'Map the crates' }),
    ev('toolCallFinished', {
      toolUseId: 'task1',
      result: placeholder,
      background: { status: 'async_launched', taskId: 'a5c2' },
    }),
    ev('toolCallStarted', { toolUseId: 'b1', name: 'Bash', kind: 'bash', input: { command: 'sleep 9' } }),
    ev('agentText', { messageId: 'm1', blockIndex: 0, text: 'An agent maps the crates.' }),
    ev('turnCompleted', { durationMs: 900, usage: {} }),
  ];
}

describe('background subagents (CU-05 = BT-13)', () => {
  it('reads both event shapes tolerantly', () => {
    const [finished, ended, unknown] = events(
      ev('toolCallFinished', {
        toolUseId: 't',
        result: placeholder,
        background: { status: 'remote_launched' },
      }),
      ev('taskEnded', { taskId: 'a1', toolUseId: 't', status: 'failed', summary: ' Agent failed ' }),
      ev('taskEnded', { taskId: 'a2', status: 'killed' }),
    );
    expect(finished).toMatchObject({ background: { status: 'remote_launched', taskId: null } });
    expect(ended).toMatchObject({
      type: 'taskEnded',
      status: 'failed',
      summary: 'Agent failed',
      ambient: false,
    });
    expect(unknown).toMatchObject({ toolUseId: null, status: 'stopped' });
    expect(events(ev('taskEnded', { status: 'completed' }))).toEqual([]);
    expect(events(ev('toolCallFinished', { toolUseId: 'x', result: placeholder }))[0]).toMatchObject({
      background: null,
    });
  });

  it('stays running after turnCompleted, with its work, and closes on its task end with its status', () => {
    const timeline = new ChatTimeline((run) => run());
    timeline.apply(events(...launched()));
    const sub = timeline.get('task1') as SubagentItem;
    expect(sub).toBeInstanceOf(SubagentItem);
    // Was: `done` at launch, with the placeholder as its report.
    expect(sub.phase).toBe('running');
    expect(sub.backgrounded).toBe(true);
    expect(sub.result).toBeNull();
    // A foreground call the turn started still settles at its end.
    expect((timeline.get('b1') as ToolItem).phase).toBe('done');

    // Its work arrives after the turn, and the CLI's notification turn ends: it runs on.
    timeline.apply(
      events(
        ev('toolCallStarted', {
          toolUseId: 'r1',
          name: 'Read',
          kind: 'read',
          input: { file_path: 'C:\\src\\Cargo.toml' },
          parentToolUseId: 'task1',
        }),
        ev('turnFailed', { subtype: 'error_during_execution', message: '' }),
      ),
    );
    expect(sub.children.map((c) => c.key)).toEqual(['r1']);
    expect(sub.toolCount).toBe(1);
    expect((timeline.get('r1') as ToolItem).phase).toBe('running');
    expect(sub.phase).toBe('running');

    // The end names only the task: the launch's task id finds the block.
    timeline.apply(
      events(ev('taskEnded', { taskId: 'a5c2', status: 'failed', summary: 'Agent "Map the crates" failed' })),
    );
    expect(sub.phase).toBe('failed');
    expect(sub.taskStatus).toBe('failed');
    expect(sub.summary).toBe('Agent "Map the crates" failed');
    expect(sub.backgrounded).toBe(false);
    expect((timeline.get('r1') as ToolItem).phase).toBe('failed');
  });

  it('closes completed and stopped tasks by their call; a process exit ends what still runs', () => {
    const timeline = new ChatTimeline((run) => run());
    timeline.apply(events(...launched()));
    timeline.apply(events(ev('taskEnded', { taskId: 'other', toolUseId: 'task1', status: 'completed' })));
    const sub = timeline.get('task1') as SubagentItem;
    expect(sub.phase).toBe('done');
    expect(sub.taskStatus).toBe('completed');
    expect(sub.summary).toBeNull();

    const stopped = new ChatTimeline((run) => run());
    stopped.apply(events(...launched()));
    stopped.apply(events(ev('taskEnded', { taskId: 'a5c2', toolUseId: 'task1', status: 'stopped' })));
    expect(stopped.get('task1')).toMatchObject({ phase: 'done', taskStatus: 'stopped' });

    const exited = new ChatTimeline((run) => run());
    exited.apply(events(...launched()));
    exited.apply(events(ev('processExited', { exitCode: 0, stopRequested: true })));
    expect(exited.get('task1')).toMatchObject({ phase: 'failed', taskStatus: null });
    // A replay without a process also ends it (CU-04).
    const replayed = new ChatTimeline((run) => run());
    replayed.apply(events(...launched()));
    replayed.settle(false);
    expect((replayed.get('task1') as SubagentItem).phase).toBe('failed');
  });

  it('keeps a foreground subagent as before: its result ends it at once', () => {
    const timeline = new ChatTimeline((run) => run());
    timeline.apply(
      events(
        ev('userPrompt', { text: 'go' }),
        ev('toolCallStarted', { toolUseId: 'task2', name: 'Agent', kind: 'task', input: {} }),
        ev('toolCallFinished', {
          toolUseId: 'task2',
          result: { text: 'Report', truncated: false, bytes: 6 },
        }),
        ev('subagentStopped', { toolUseId: 'task2', agentType: 'Explore', description: '' }),
      ),
    );
    expect(timeline.get('task2')).toMatchObject({ phase: 'done', background: false });
    expect((timeline.get('task2') as SubagentItem).result?.text).toBe('Report');
  });
});

describe('the activity sub-store keeps the background tasks (W2-13 minimum)', () => {
  function runtime() {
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
    return { rt, emit: (batch: SessionEvent[]) => handler(batch) };
  }
  const hooks = () => ({
    reloadSessions: vi.fn(async () => {}),
    patchSession: vi.fn(),
    projectOf: () => 'p1',
  });

  it('records a launch as running and its end with the status and summary', async () => {
    const { rt, emit } = runtime();
    const store = new SessionsStore(
      () => rt,
      hooks(),
      (run) => run(),
    );
    await store.open('s1');
    emit(launched());
    const activity = store.get('s1')?.parts.activity;
    expect(activity?.running).toMatchObject([{ taskId: 'a5c2', toolUseId: 'task1', status: 'running' }]);
    emit([ev('taskEnded', { taskId: 'a5c2', toolUseId: 'task1', status: 'completed', summary: 'done' })]);
    expect(activity?.running).toEqual([]);
    expect(activity?.tasks.get('a5c2')).toMatchObject({ status: 'completed', summary: 'done' });
    // A task this chat never saw launched is left to W2-10's task events.
    emit([ev('taskEnded', { taskId: 'bash1', status: 'completed' })]);
    expect(activity?.tasks.size).toBe(1);
  });

  it('ends what still runs when the process exits', async () => {
    const { rt, emit } = runtime();
    const store = new SessionsStore(
      () => rt,
      hooks(),
      (run) => run(),
    );
    await store.open('s1');
    emit(launched());
    emit([ev('processExited', { exitCode: 0, stopRequested: true })]);
    const activity = store.get('s1')?.parts.activity;
    expect(activity?.running).toEqual([]);
    expect(activity?.tasks.get('a5c2')?.status).toBe('stopped');
  });
});
