// Sign out, remove and sign in again over running chats (accounts-settings.md 6.5): the account's
// chats stop only with the answer of the dialog, never on the way to it; "No" stops nothing and
// changes nothing; a failure stays in the dialog.
import { describe, expect, it, vi } from 'vitest';
import { notConnected } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { ProfileView, Result } from '$lib/runtime/types';
import { AccountsStore } from './accounts.svelte';
import type { LinkStore } from './link.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const view = (id: string, over: Partial<ProfileView> = {}) =>
  ({
    profile: { id, label: id },
    signIn: 'signedIn',
    removed: false,
    runningSessions: 0,
    reloginReplacesSystemLogin: false,
    ...over,
  }) as ProfileView;

function world(views: ProfileView[]) {
  const profiles = {
    ...notConnected.profiles,
    list: vi.fn(async () => ok(views)),
    projectAccounts: vi.fn(async () => ok({})),
    logout: vi.fn(async (id: string) => ok(view(id, { signIn: 'signedOut' }))),
    remove: vi.fn(async () => ok(null)),
  };
  const rt: Runtime = { ...notConnected, available: true, profiles };
  const link = { busy: vi.fn(() => false), again: vi.fn(), open: vi.fn() };
  const reloadSessions = vi.fn(async () => {});
  const store = new AccountsStore({
    rt: () => rt,
    link: () => link as unknown as LinkStore,
    reloadSessions,
  });
  return { store, profiles, link, reloadSessions };
}

describe('the account dialogs', () => {
  it('stop the running chats only with "Yes"', async () => {
    const w = world([view('work1234', { runningSessions: 2 })]);
    await w.store.load();
    w.store.ask('signOut', 'work1234');
    await w.store.reload();
    expect(w.store.dialog).toEqual({ kind: 'signOut', id: 'work1234', place: 'dialog' });
    expect(w.profiles.logout).not.toHaveBeenCalled();
    w.store.dismiss();
    expect(w.store.dialog).toBeNull();
    expect(w.profiles.logout).not.toHaveBeenCalled();

    w.store.ask('signOut', 'work1234');
    await w.store.confirm();
    expect(w.profiles.logout).toHaveBeenCalledExactlyOnceWith('work1234', true);
    expect(w.store.dialog).toBeNull();

    w.store.ask('remove', 'work1234');
    expect(w.profiles.remove).not.toHaveBeenCalled();
    await w.store.confirm();
    expect(w.profiles.remove).toHaveBeenCalledExactlyOnceWith('work1234', true);
    // The removed account's chats show it.
    expect(w.reloadSessions).toHaveBeenCalledOnce();
  });

  it('stop nothing where nothing runs', async () => {
    const w = world([view('home5678')]);
    await w.store.load();
    w.store.ask('signOut', 'home5678');
    await w.store.confirm();
    expect(w.profiles.logout).toHaveBeenCalledExactlyOnceWith('home5678', false);
  });

  it('keep a refusal in the dialog', async () => {
    const w = world([view('work1234', { runningSessions: 1 })]);
    w.profiles.logout.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'sessionsStarting', message: 'a chat is starting' },
    });
    await w.store.load();
    w.store.ask('signOut', 'work1234');
    await w.store.confirm();
    expect(w.store.dialog?.kind).toBe('signOut');
    expect(w.store.refused?.code).toBe('sessionsStarting');
    expect(w.store.busy).toBe(false);
  });

  it('ask before signing in again over running chats, or over the terminal’s login', async () => {
    const w = world([
      view('work1234', { runningSessions: 1 }),
      view('shared', { reloginReplacesSystemLogin: true }),
      view('home5678'),
    ]);
    await w.store.load();
    await w.store.signInAgain('home5678', 'card');
    expect(w.link.again).toHaveBeenCalledExactlyOnceWith('home5678', 'card');

    await w.store.signInAgain('work1234');
    expect(w.store.dialog).toEqual({ kind: 'signInAgain', id: 'work1234', place: 'dialog' });
    expect(w.link.again).toHaveBeenCalledOnce();
    await w.store.confirm();
    expect(w.link.again).toHaveBeenLastCalledWith('work1234', 'dialog', true);

    await w.store.signInAgain('shared');
    expect(w.store.dialog?.kind).toBe('signInAgain');
    w.store.dismiss();
    expect(w.link.again).toHaveBeenCalledTimes(2);
  });
});
