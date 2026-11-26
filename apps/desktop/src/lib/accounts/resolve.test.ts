// The account of a new chat (accounts-settings.md A9): the draft's pick, the project's memory, the
// project's latest chat, the latest chat anywhere, the first signed-in account.
import { describe, expect, it } from 'vitest';
import type { SessionListItem } from '$lib/ipc/client';
import type { ProfileView } from '$lib/runtime/types';
import { resolveAccount, type ResolveInput } from './resolve';

const view = (id: string, over: Partial<ProfileView> = {}) =>
  ({ profile: { id }, removed: false, signIn: 'signedIn', ...over }) as ProfileView;
const chat = (id: string, project: string, profile: string, at: number, archived = false) =>
  ({
    session: {
      id,
      projectId: project,
      profileId: profile,
      archived,
      createdAt: at,
      status: { state: 'idle' },
    },
    lastEventAt: at,
  }) as unknown as SessionListItem;

const A = view('a');
const B = view('b');
const C = view('c');
const base: ResolveInput<ProfileView> = {
  views: [A, B, C],
  pick: null,
  project: 'p1',
  memory: {},
  chats: [],
};
const id = (input: Partial<ResolveInput<ProfileView>>) =>
  resolveAccount({ ...base, ...input })?.profile.id ?? null;

describe('the account of a new chat (A9)', () => {
  it('takes the first of: pick, memory, the project’s latest chat, the latest chat, the first signed in', () => {
    const chats = [chat('x', 'p2', 'c', 50), chat('y', 'p1', 'b', 10)];
    expect(id({ pick: 'a', memory: { p1: 'b' }, chats })).toBe('a');
    expect(id({ memory: { p1: 'c' }, chats })).toBe('c');
    expect(id({ memory: { p2: 'a' }, chats })).toBe('b');
    expect(id({ project: 'p3', chats })).toBe('c');
    expect(id({ views: [view('a', { signIn: 'signedOut' }), B], chats: [] })).toBe('b');
    expect(id({ views: [view('a', { signIn: 'signedOut' })], chats: [] })).toBe('a');
    expect(id({ views: [] })).toBeNull();
    expect(id({ project: null, chats })).toBe('c');
  });

  it('skips removed accounts at every step, and archived chats', () => {
    const gone = view('b', { removed: true });
    expect(id({ views: [A, gone, C], pick: 'b', memory: { p1: 'b' } })).toBe('a');
    expect(id({ views: [A, gone, C], chats: [chat('y', 'p1', 'b', 10), chat('z', 'p1', 'c', 5)] })).toBe('c');
    expect(id({ chats: [chat('y', 'p1', 'b', 10, true), chat('z', 'p2', 'c', 5)] })).toBe('c');
    expect(id({ views: [view('a', { removed: true })] })).toBeNull();
  });

  it('keeps a signed-out account that was chosen: it signs in, nothing else takes its place', () => {
    const out = view('b', { signIn: 'signedOut' });
    expect(id({ views: [A, out], pick: 'b' })).toBe('b');
    expect(id({ views: [A, out], memory: { p1: 'b' } })).toBe('b');
    expect(id({ views: [A, out], chats: [chat('y', 'p1', 'b', 10)] })).toBe('b');
  });

  it('gives the same answer whatever the limits, figures, errors or running chats are', () => {
    const input = { memory: { p1: 'b' }, chats: [chat('y', 'p1', 'a', 10)] };
    for (const over of [
      { runningSessions: 9 },
      { message: 'You have reached your limit' },
      { signIn: 'mismatch' as const, wrongKind: true },
      { signIn: 'identityChanged' as const },
      { loginExpiresAt: 1 },
    ])
      expect(id({ ...input, views: [A, view('b', over), C] })).toBe('b');
  });
});
