// W3-12: the branch itself, on the dialog's button: one runtime call; the first message only
// when the user typed one, on the same click; the trust gate continues exactly this branch; a
// refusal sends nothing. No account is part of any request (C5).

import { describe, expect, it, vi } from 'vitest';
import type { Runtime } from '$lib/runtime/ports';
import type { ChatSendResult, Result } from '$lib/runtime/types';
import { branchOptions } from './branch.svelte';
import { SessionsStore } from './sessions.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const refused = (code: string): Result<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message: `${code} message` },
});

function setup() {
  const sessions = {
    branch: vi.fn(async (): Promise<Result<{ sessionId: string }>> => ok({ sessionId: 'b1' })),
    send: vi.fn(async (): Promise<Result<ChatSendResult>> =>
      ok({ queued: false, held: false, reason: null, itemId: 'u1' }),
    ),
    options: vi.fn(async () => ok({ model: null, permissionMode: null, effort: null, ultracode: null })),
  };
  const trust = { status: vi.fn(async () => refused('noStatus')), accept: vi.fn() };
  const rt = { available: true, sessions, trust } as unknown as Runtime;
  const reloads = vi.fn(async () => {});
  const store = new SessionsStore(
    () => rt,
    {
      reloadSessions: reloads,
      patchSession: () => {},
      projectOf: () => 'proj',
      titleOf: (id) => (id === 's1' ? 'Fix login bug' : ''),
    },
    (run) => run(),
  );
  return { store, sessions, reloads, trust };
}

const request = (text = '', fromItem: string | null = null) => ({
  sourceId: 's1',
  projectId: 'proj',
  worktreeId: null,
  fromItem,
  text,
});

describe('Branch chat (W3-12)', () => {
  it('starts the branch in one call and sends nothing without a typed message', async () => {
    const { store, sessions, reloads } = setup();
    const opened: string[] = [];
    const r = await store.branch({ ...request(), onBranched: (id) => opened.push(id) });
    expect(r).toEqual(ok('b1'));
    expect(sessions.branch).toHaveBeenCalledTimes(1);
    expect(sessions.branch).toHaveBeenCalledWith('s1', null, expect.any(Function));
    expect(sessions.send).not.toHaveBeenCalled();
    expect(reloads).toHaveBeenCalledTimes(1);
    expect(opened).toEqual(['b1']);
    const live = store.get('b1');
    expect(live?.running).toBe(true);
    expect(live?.attached).toBe(true);
    expect(live?.state).toBe('starting');
    // Nothing stored to read: the new chat shows its column and composer, not "Loading…".
    expect(live?.loaded).toBe(true);
    // Blank text is no message either.
    await store.branch(request('   '));
    expect(sessions.send).not.toHaveBeenCalled();
  });

  it('sends the typed first message on the same click, after the branch started', async () => {
    const { store, sessions } = setup();
    await store.branch(request('try the other fix', 'u-latest'));
    expect(sessions.branch).toHaveBeenCalledWith('s1', 'u-latest', expect.any(Function));
    expect(sessions.send).toHaveBeenCalledTimes(1);
    expect(sessions.send).toHaveBeenCalledWith('b1', { text: 'try the other fix', attachments: [] });
    expect(sessions.branch.mock.invocationCallOrder[0]).toBeLessThan(
      sessions.send.mock.invocationCallOrder[0] ?? 0,
    );
    // The bubble shows in the new chat.
    expect(store.get('b1')?.timeline.items.some((i) => i.kind === 'user')).toBe(true);
    // It keeps its source's title, as the runtime stores it; the message does not rename it.
    expect(store.get('b1')?.title).toBe('Fix login bug');
  });

  it('a refusal sends nothing and opens nothing', async () => {
    const { store, sessions, reloads } = setup();
    sessions.branch.mockResolvedValueOnce(refused('noTranscript'));
    const opened: string[] = [];
    const r = await store.branch({ ...request('hello'), onBranched: (id) => opened.push(id) });
    expect(r?.status).toBe('error');
    expect(sessions.send).not.toHaveBeenCalled();
    expect(reloads).not.toHaveBeenCalled();
    expect(opened).toEqual([]);
  });

  it('the trust gate continues exactly this branch, with the source’s session mods', async () => {
    const { store, sessions } = setup();
    sessions.branch.mockResolvedValueOnce(refused('trustRequired'));
    expect(await store.branch(request('hello'))).toBeNull();
    expect(store.trust).toMatchObject({ projectId: 'proj', sessionId: 's1', then: 'branch' });
    expect(sessions.send).not.toHaveBeenCalled();
    expect(sessions.branch).toHaveBeenCalledTimes(1);
    store.cancelTrust();
    expect(sessions.branch).toHaveBeenCalledTimes(1);
  });

  it('one branch at a time', async () => {
    const { store, sessions } = setup();
    const first = store.branch(request());
    expect(await store.branch(request())).toBeNull();
    await first;
    expect(sessions.branch).toHaveBeenCalledTimes(1);
  });

  it('a branch never starts in Bypass (D2)', () => {
    const o = {
      model: 'opus',
      permissionMode: 'bypassPermissions' as const,
      effort: 'high' as const,
      ultracode: true,
    };
    expect(branchOptions(o)).toEqual({ ...o, permissionMode: 'default' });
    const plan = { ...o, permissionMode: 'plan' as const };
    expect(branchOptions(plan)).toEqual(plan);
  });
});
