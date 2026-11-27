// W2-05 in the session store: a failed attach and its Reload (CU-20), an exit that never
// replaces an error (BT-12), the live region's announcements for live events only (CU-22),
// and a tool row that waits while its card is open (E8).

import { describe, expect, it, vi } from 'vitest';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { Result, SessionEvent } from '$lib/runtime/types';
import { ToolItem } from '$lib/chat/timeline.svelte';
import { stepMark } from '$lib/chat/steps';
import { SessionsStore, type LiveSession } from '$lib/stores/sessions.svelte';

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
const done = (running: boolean) => ev('replayDone', { lastSeq: 0, running }, { seq: 0 });
const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });

function runtime(attach: (onEvents: EventsHandler, n: number) => Promise<Result<boolean>>) {
  let handler: EventsHandler = () => {};
  let n = 0;
  const attachEvents = vi.fn(async (_id: string, _after: number, onEvents: EventsHandler) => {
    handler = onEvents;
    return attach(onEvents, ++n);
  });
  const rt: Runtime = {
    ...notConnected,
    available: true,
    replayMarker: true,
    sessions: { ...notConnected.sessions, attachEvents },
    interactions: { open: vi.fn(async () => ok([])), answer: vi.fn(async () => ok(null)) },
  };
  return { rt, attachEvents, emit: (batch: SessionEvent[]) => handler(batch) };
}

const hooks = () => ({
  reloadSessions: vi.fn(async () => {}),
  patchSession: vi.fn(),
  projectOf: vi.fn(() => 'p1'),
  profileOf: vi.fn(() => 'a1'),
});
const store = (rt: Runtime) =>
  new SessionsStore(
    () => rt,
    hooks(),
    (run) => run(),
  );
const chat = (s: SessionsStore): LiveSession => {
  const live = s.get('s1');
  if (!live) throw new Error('not open');
  return live;
};

describe('a chat whose events could not be read (CU-20)', () => {
  it('keeps the error for the tail, and Reload reads again on the click', async () => {
    const r = runtime(async (onEvents, n) => {
      if (n === 1)
        return {
          status: 'error',
          error: { kind: 'storage', code: 'storage', message: 'database is locked' },
        };
      onEvents([ev('userPrompt', { text: 'hi' }), done(false)]);
      return ok(false);
    });
    const s = store(r.rt);
    await s.open('s1');
    expect(chat(s).attachError?.message).toBe('database is locked');
    expect(chat(s).timeline.items).toEqual([]);
    // Opening it again does nothing on its own; Reload does.
    expect(r.attachEvents).toHaveBeenCalledTimes(1);
    await s.reload('s1');
    expect(r.attachEvents).toHaveBeenCalledTimes(2);
    expect(chat(s).attachError).toBeNull();
    expect(chat(s).timeline.items.map((i) => i.kind)).toEqual(['user']);
  });
});

describe('an exit after an error (BT-12)', () => {
  it('keeps the error state, also for a refusal the runtime ended', async () => {
    const r = runtime(async () => ok(true));
    const s = store(r.rt);
    await s.open('s1');
    r.emit([done(true)]);
    r.emit([
      ev('warning', { code: 'apiKeySource', message: 'This account reports an API key.' }),
      ev('statusChanged', { state: 'error', reason: 'apiKeySource' }),
      ev('processExited', { exitCode: 0, stopRequested: true, idleExit: false, refused: 'apiKeySource' }),
    ]);
    expect(chat(s).state).toBe('error');
    expect(chat(s).stateReason).toBe('apiKeySource');
    // The exit did not turn it into "exited"; the warning is no row of the transcript.
    expect(chat(s).timeline.items.map((i) => i.kind)).toEqual([]);
    r.emit([
      ev('statusChanged', { state: 'error', reason: 'turnFailed' }),
      ev('processExited', { exitCode: 0, stopRequested: false, idleExit: false }),
    ]);
    expect(chat(s).state).toBe('error');
  });
});

describe('the live region (CU-22)', () => {
  it('announces a live finished turn and a new card, never a replay', async () => {
    const request = (id: string): Value => ({
      id,
      sessionId: 's1',
      itemId: null,
      kind: { type: 'permission' },
      title: 'Bash',
      payload: { toolName: 'Bash', toolInput: {}, toolUseId: 't1' },
      options: [],
      form: null,
      expiresAt: null,
    });
    const r = runtime(async (onEvents) => {
      onEvents([
        ev('userPrompt', { text: 'old' }),
        ev('turnCompleted', { durationMs: 1, usage: {} }),
        ev('interactionOpened', { request: request('old') }),
        ev('interactionClosed', { requestId: 'old', reason: 'sessionEnded' }),
        done(true),
      ]);
      return ok(true);
    });
    const s = store(r.rt);
    await s.open('s1');
    expect(chat(s).parts.activity.announcement).toBeNull();
    r.emit([ev('toolCallStarted', { toolUseId: 't1', name: 'Bash', kind: 'bash', input: {} })]);
    r.emit([ev('interactionOpened', { request: request('c1') })]);
    expect(chat(s).parts.activity.announcement).toMatchObject({
      kind: 'card',
      request: { title: 'Bash' },
      n: 1,
    });
    // The row the card asks about waits (E8).
    const row = chat(s).timeline.get('t1') as ToolItem;
    const mark = () => stepMark({ kind: 'call', key: 't1', item: row }, s.cardForTool('t1'));
    expect(mark()).toBe('waits');
    expect(s.cardForTool('t1')?.status).toBe('open');
    r.emit([
      ev('interactionAnswered', { requestId: 'c1', optionId: 'allow-once' }),
      ev('turnCompleted', { durationMs: 1, usage: {} }),
    ]);
    expect(chat(s).parts.activity.announcement).toMatchObject({ kind: 'finished', n: 2 });
    expect(row.phase).toBe('done');
    expect(mark()).toBeNull();
  });
});
