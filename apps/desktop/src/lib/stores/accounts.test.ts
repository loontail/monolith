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

describe('reading the accounts', () => {
  it('shows the answer of the last read: an earlier one that comes later is no news', async () => {
    const w = world([]);
    const answers: ((views: ProfileView[]) => void)[] = [];
    w.profiles.list.mockImplementation(
      () => new Promise((resolve) => answers.push((views) => resolve(ok(views)))),
    );
    // Two switches turned at once: each change is followed by a read.
    let firstDone = false;
    const first = w.store.reload().then(() => (firstDone = true));
    const second = w.store.reload();
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]?.([view('work1234', { continueTo: ['home5678', 'clnt9012'] })]);
    await second;
    answers[0]?.([view('work1234', { continueTo: ['home5678'] })]);
    await first;
    expect(firstDone).toBe(true);
    expect(w.store.view('work1234')?.continueTo).toEqual(['home5678', 'clnt9012']);
  });

  it('a read from before a rename does not put the old name back', async () => {
    const w = world([view('work1234')]);
    await w.store.load();
    let answer: (views: ProfileView[]) => void = () => undefined;
    w.profiles.list.mockImplementationOnce(() => new Promise((resolve) => (answer = (v) => resolve(ok(v)))));
    const read = w.store.reload();
    const renamed = { ...view('work1234'), profile: { id: 'work1234', label: 'Claude Work' } } as ProfileView;
    vi.spyOn(w.profiles, 'rename').mockResolvedValueOnce(ok(renamed));
    expect(await w.store.rename('work1234', 'Claude Work')).toBeNull();
    answer([view('work1234')]);
    await read;
    expect(w.store.view('work1234')?.profile.label).toBe('Claude Work');
  });
});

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

  it('ask before signing in again over running chats, and only then', async () => {
    const w = world([view('work1234', { runningSessions: 1 }), view('home5678')]);
    await w.store.load();
    await w.store.signInAgain('home5678', 'card');
    expect(w.link.again).toHaveBeenCalledExactlyOnceWith('home5678', 'card');

    await w.store.signInAgain('work1234');
    expect(w.store.dialog).toEqual({ kind: 'signInAgain', id: 'work1234', place: 'dialog' });
    expect(w.link.again).toHaveBeenCalledOnce();
    await w.store.confirm();
    expect(w.link.again).toHaveBeenLastCalledWith('work1234', 'dialog', true);
    expect(w.link.again).toHaveBeenCalledTimes(2);
  });
});
