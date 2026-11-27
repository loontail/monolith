// A chat's event channel lives as long as the chat (qa-perf): what it calls must hold nothing of the
// call that made it. A closure made inside `launch` or `branch` shares that call's scope, so it kept
// the request, its `onStarted` or `onBranched`, and through it the whole view that sent it: every
// chat started from New chat kept a New chat view of about 500 DOM nodes until the app ended.

import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import { DEFAULT_OPTIONS, type Result } from '$lib/runtime/types';
import { SessionsStore } from './sessions.svelte';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });

/** The runtime keeps every handler it was given, as the channels of live chats do. */
function setup() {
  const channels: EventsHandler[] = [];
  const keep = (onEvents: EventsHandler) => void channels.push(onEvents);
  const rt: Runtime = {
    ...notConnected,
    available: true,
    sessions: {
      ...notConnected.sessions,
      start: vi.fn(async (_project, _profile, _options, onEvents) => {
        keep(onEvents);
        return ok({ sessionId: 'n1', setup: null });
      }),
      branch: vi.fn(async (_source, _from, onEvents) => {
        keep(onEvents);
        return ok({ sessionId: 'b1' });
      }),
      send: vi.fn(async () => ok({ queued: false, held: false, reason: null, itemId: 'u1' })),
      options: vi.fn(async () => ok({ model: null, permissionMode: null, effort: null, ultracode: null })),
    },
  };
  const store = new SessionsStore(
    () => rt,
    { reloadSessions: vi.fn(async () => {}), patchSession: vi.fn(), projectOf: () => 'p1' },
    (run) => run(),
  );
  return { store, channels };
}

/** True when nothing holds `made()`'s view once `use` is done with it. */
async function released(use: (view: { name: string }) => Promise<unknown>): Promise<boolean> {
  let ref: WeakRef<object> | null = null;
  await (async () => {
    const view = { name: 'the view that sent it' };
    ref = new WeakRef(view);
    await use(view);
  })();
  // A WeakRef's target lives to the end of the task that made or read it.
  await new Promise((resolve) => setTimeout(resolve, 0));
  gc();
  return (ref as WeakRef<object> | null)?.deref() === undefined;
}

describe("a chat's event channel (qa-perf)", () => {
  it('keeps nothing of the view that started the chat', async () => {
    const { store, channels } = setup();
    const gone = await released((view) =>
      store.start({
        projectId: 'p1',
        profileId: 'a1',
        options: DEFAULT_OPTIONS,
        text: 'Hello',
        attachments: [],
        onStarted: () => void view.name,
      }),
    );
    expect(channels).toHaveLength(1);
    expect(gone).toBe(true);
  });

  it('keeps nothing of the dialog that branched the chat', async () => {
    const { store, channels } = setup();
    const gone = await released((view) =>
      store.branch({
        sourceId: 's1',
        projectId: 'p1',
        worktreeId: null,
        fromItem: null,
        text: '',
        onBranched: () => void view.name,
      }),
    );
    expect(channels).toHaveLength(1);
    expect(gone).toBe(true);
  });
});
