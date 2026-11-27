// What a chat's state keeps of the views that showed it (qa-perf). The state lives as long as the app;
// a reactive part of it made while a component runs keeps that component's context, and with it
// everything the component gave its rows: once every chat kept the first chat view that opened it.

import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, settle, show } from '$lib/components/ui/dom';
import { notConnected } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { Result } from '$lib/runtime/types';
import OpensChat from './fixtures/OpensChat.svelte';
import { SessionsStore } from './sessions.svelte';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });

function store(): SessionsStore {
  const rt: Runtime = {
    ...notConnected,
    available: true,
    sessions: { ...notConnected.sessions, attachEvents: vi.fn(async () => ok(true)) },
    interactions: { open: vi.fn(async () => ok([])), answer: vi.fn(async () => ok(null)) },
  };
  return new SessionsStore(
    () => rt,
    { reloadSessions: vi.fn(async () => {}), patchSession: vi.fn(), projectOf: () => 'p1' },
    (run) => void run,
  );
}

afterEach(cleanup);

describe("a chat's state (qa-perf)", () => {
  it('keeps nothing of the view that opened it once that view is gone', async () => {
    const sessions = store();
    let ref: WeakRef<object> | null = null;
    await (async () => {
      const view = { name: 'the first chat view' };
      ref = new WeakRef(view);
      show(OpensChat, { store: sessions, id: 's1', view });
      await settle();
    })();
    expect(sessions.get('s1')?.attached).toBe(true);
    await cleanup();
    // A WeakRef's target lives to the end of the task that made or read it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    gc();
    expect((ref as WeakRef<object> | null)?.deref()).toBeUndefined();
    // The chat's state itself stays, for the next view.
    expect(sessions.get('s1')).toBeDefined();
  });
});
