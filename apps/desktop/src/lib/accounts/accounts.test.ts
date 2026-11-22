import { describe, expect, it, vi } from 'vitest';
import type { ProfilePort } from '$lib/runtime/ports';
import { BufferedTerminal } from '$lib/runtime/terminal';
import type { DefaultLoginView, ProfileView, Result } from '$lib/runtime/types';
import { profile } from '$lib/testing';
import { AddAccountFlow } from './flow.svelte';
import {
  accountState,
  ACCOUNT_COLORS,
  defaultColor,
  defaultLabel,
  expiresSoon,
  EXPIRY_WARNING_MS,
  labelProblem,
  signInOutcome,
  viewFromProfile,
} from './model';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });

function view(id: string, signIn: ProfileView['signIn'], extra: Partial<ProfileView> = {}): ProfileView {
  return { ...viewFromProfile(profile(id, id, signIn === 'signedIn')), signIn, ...extra };
}

function ports(over: Partial<ProfilePort> = {}) {
  const terminal = new BufferedTerminal({ write: vi.fn(), resize: vi.fn(), close: vi.fn() }, 'login-1');
  const closeSpy = vi.spyOn(terminal, 'close');
  const detected: DefaultLoginView = {
    signIn: 'signedIn',
    message: null,
    loginExpiresAt: null,
    configDirectory: null,
    alreadyAdopted: false,
  };
  const port: ProfilePort = {
    list: vi.fn(async () => ok([])),
    create: vi.fn(async (label: string) =>
      ok(view('new12345', 'needsSignIn', { profile: profile('new12345', label, false) })),
    ),
    loginStart: vi.fn(async () => ok(terminal)),
    loginAttach: vi.fn(async () => ok(terminal)),
    checkSignIn: vi.fn(async () => ok(view('new12345', 'signedIn'))),
    adoptDefaultDetect: vi.fn(async () => ok(detected)),
    adoptDefault: vi.fn(async (label: string) =>
      ok(view('default', 'signedIn', { isDefault: true, profile: profile('default', label) })),
    ),
    update: vi.fn(async () => ok(view('x', 'signedIn'))),
    logout: vi.fn(async () => ok(view('x', 'signedOut'))),
    remove: vi.fn(async () => ok(null)),
    ...over,
  };
  return { port, terminal, closeSpy };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('account helpers', () => {
  it('suggests Personal, then Work, then numbered labels', () => {
    expect(defaultLabel([])).toBe('Personal');
    expect(defaultLabel(['personal'])).toBe('Work');
    expect(defaultLabel(['Personal', 'Work'])).toBe('Account 3');
    expect(defaultLabel(['Personal', 'Work', 'Account 3'])).toBe('Account 4');
  });

  it('picks an unused swatch', () => {
    expect(defaultColor([])).toBe(ACCOUNT_COLORS[0]);
    expect(defaultColor([ACCOUNT_COLORS[0] as string])).toBe(ACCOUNT_COLORS[1]);
    expect(defaultColor([...ACCOUNT_COLORS])).toBe(ACCOUNT_COLORS[0]);
  });

  it('checks labels', () => {
    expect(labelProblem('  ')).toBe('empty');
    expect(labelProblem('x'.repeat(41))).toBe('tooLong');
    expect(labelProblem(' Work ')).toBeNull();
  });

  it('maps sign-in states to what the list shows', () => {
    expect(accountState({ signIn: 'signedIn', removed: false })).toBe('signedIn');
    expect(accountState({ signIn: 'needsSignIn', removed: false })).toBe('needsSignIn');
    expect(accountState({ signIn: 'signedOut', removed: false })).toBe('expired');
    expect(accountState({ signIn: 'mismatch', removed: false })).toBe('mismatch');
    expect(accountState({ signIn: 'identityChanged', removed: false })).toBe('mismatch');
    expect(accountState({ signIn: 'signedIn', removed: true })).toBe('removed');
  });

  it('warns 10 days before the login expires', () => {
    expect(expiresSoon({ signIn: 'signedIn', loginExpiresAt: 1000 + EXPIRY_WARNING_MS - 1 }, 1000)).toBe(
      true,
    );
    expect(expiresSoon({ signIn: 'signedIn', loginExpiresAt: 1000 + EXPIRY_WARNING_MS + 1 }, 1000)).toBe(
      false,
    );
    expect(expiresSoon({ signIn: 'signedIn', loginExpiresAt: null }, 1000)).toBe(false);
    expect(expiresSoon({ signIn: 'signedOut', loginExpiresAt: 0 }, 1000)).toBe(false);
  });

  it('reads sign-in outcomes', () => {
    expect(signInOutcome({ signIn: 'signedIn' })).toBe('success');
    expect(signInOutcome({ signIn: 'mismatch' })).toBe('mismatch');
    expect(signInOutcome({ signIn: 'identityChanged' })).toBe('identityChanged');
    expect(signInOutcome({ signIn: 'needsSignIn' })).toBe('notYet');
    expect(signInOutcome({ signIn: 'signedOut' })).toBe('notYet');
  });

  it('derives a view from a stored profile without the runtime', () => {
    expect(viewFromProfile(profile('a', 'A', true)).signIn).toBe('signedIn');
    expect(viewFromProfile(profile('b', 'B', false)).signIn).toBe('needsSignIn');
  });
});

describe('AddAccountFlow (docs/design/ui-sessions.md 1)', () => {
  it('opens on identity with defaults and offers the existing sign-in', async () => {
    const { port } = ports();
    const changed = vi.fn();
    const flow = new AddAccountFlow(() => port, { changed });
    flow.start([{ label: 'Personal', color: ACCOUNT_COLORS[0] as string }]);
    expect(flow.open).toBe(true);
    expect(flow.step.name).toBe('identity');
    expect(flow.label).toBe('Work');
    expect(flow.color).toBe(ACCOUNT_COLORS[1]);
    expect(flow.detecting).toBe(true);
    await flush();
    expect(flow.canAdopt).toBe(true);
    // Detection alone adopts nothing.
    expect(port.adoptDefault).not.toHaveBeenCalled();
  });

  it('adopts only on the click, then shows the result', async () => {
    const { port } = ports();
    const changed = vi.fn();
    const flow = new AddAccountFlow(() => port, { changed });
    flow.start([]);
    await flush();
    await flow.useExisting();
    expect(port.adoptDefault).toHaveBeenCalledWith('Personal', ACCOUNT_COLORS[0]);
    expect(flow.step).toMatchObject({ name: 'result', adopted: true });
    expect(changed).toHaveBeenCalled();
  });

  it('does not offer an existing sign-in that is missing or already adopted', async () => {
    for (const detected of [
      { signIn: 'signedOut', alreadyAdopted: false },
      { signIn: 'signedIn', alreadyAdopted: true },
    ] as const) {
      const { port } = ports({
        adoptDefaultDetect: vi.fn(async () =>
          ok({ ...detected, message: null, loginExpiresAt: null, configDirectory: null }),
        ),
      });
      const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
      flow.start([]);
      await flush();
      expect(flow.canAdopt).toBe(false);
      await flow.useExisting();
      expect(port.adoptDefault).not.toHaveBeenCalled();
    }
  });

  it('creates the profile, opens the login terminal and settles on the check', async () => {
    const { port, terminal, closeSpy } = ports();
    const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
    flow.start([]);
    flow.label = '  Client  ';
    await flow.continue();
    expect(port.create).toHaveBeenCalledWith('Client', ACCOUNT_COLORS[0]);
    expect(flow.step).toMatchObject({ name: 'signIn', terminal: null });
    await flow.openTerminal({ cols: 100, rows: 30 });
    expect(port.loginStart).toHaveBeenCalledWith('new12345', { cols: 100, rows: 30 });
    expect(flow.step).toMatchObject({ name: 'signIn', terminal });
    // A second open does nothing while a terminal is there.
    await flow.openTerminal({ cols: 100, rows: 30 });
    expect(port.loginStart).toHaveBeenCalledTimes(1);
    await flow.checkSignIn();
    expect(port.checkSignIn).toHaveBeenCalledWith('new12345', null);
    expect(flow.step).toMatchObject({ name: 'result', adopted: false });
    expect(closeSpy).toHaveBeenCalled();
    // The flow never wrote to the terminal.
    expect(terminal.closed).toBe(true);
  });

  it('continues a sign-in that is still open instead of starting another', async () => {
    const { port, terminal } = ports();
    const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
    flow.startSignIn(view('new12345', 'needsSignIn', { loginTerminal: 'login-7' }));
    await flow.openTerminal({ cols: 80, rows: 24 });
    expect(port.loginAttach).toHaveBeenCalledWith('login-7');
    expect(port.loginStart).not.toHaveBeenCalled();
    expect(flow.step).toMatchObject({ name: 'signIn', terminal });
  });

  it('stays on the terminal while not signed in yet', async () => {
    const { port } = ports({ checkSignIn: vi.fn(async () => ok(view('new12345', 'needsSignIn'))) });
    const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
    flow.start([]);
    await flow.continue();
    await flow.openTerminal({ cols: 80, rows: 24 });
    await flow.checkSignIn();
    expect(flow.step).toMatchObject({ name: 'signIn', notYet: true });
  });

  it('takes the sign-in result the runtime reports when the login ends', async () => {
    const { port } = ports();
    const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
    flow.start([]);
    await flow.continue();
    await flow.openTerminal({ cols: 80, rows: 24 });
    flow.onTerminalEvent({ type: 'exited', exitCode: 0 });
    expect(flow.step).toMatchObject({ name: 'signIn', ended: true });
    flow.onTerminalEvent({ type: 'signIn', profile: view('new12345', 'mismatch', { message: 'Console' }) });
    expect(flow.step).toMatchObject({ name: 'result' });
    // Try again reopens the terminal step.
    flow.tryAgain();
    expect(flow.step).toMatchObject({ name: 'signIn', terminal: null, ended: false });
  });

  it('switches identity only on the explicit confirm', async () => {
    const changedView = view('new12345', 'identityChanged', { message: 'other org' });
    const checkSignIn = vi
      .fn<ProfilePort['checkSignIn']>()
      .mockResolvedValueOnce(ok(changedView))
      .mockResolvedValueOnce(ok(view('new12345', 'signedIn')));
    const { port } = ports({ checkSignIn });
    const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
    flow.startSignIn(view('new12345', 'signedOut'));
    await flow.openTerminal({ cols: 80, rows: 24 });
    await flow.checkSignIn();
    expect(checkSignIn).toHaveBeenLastCalledWith('new12345', null);
    expect(flow.step).toMatchObject({ name: 'result' });
    await flow.acceptNewIdentity();
    expect(checkSignIn).toHaveBeenLastCalledWith('new12345', { view: changedView });
    expect(flow.step).toMatchObject({ name: 'result', profile: { signIn: 'signedIn' } });
  });

  it('cancel closes the terminal, even one that arrives late', async () => {
    let resolve: (r: Result<BufferedTerminal>) => void = () => {};
    const late = new BufferedTerminal({ write: vi.fn(), resize: vi.fn(), close: vi.fn() });
    const lateClose = vi.spyOn(late, 'close');
    const { port } = ports({
      loginStart: vi.fn(() => new Promise<Result<BufferedTerminal>>((r) => (resolve = r))),
    });
    const changed = vi.fn();
    const flow = new AddAccountFlow(() => port, { changed });
    flow.start([]);
    await flow.continue();
    const opening = flow.openTerminal({ cols: 80, rows: 24 });
    flow.cancel();
    expect(flow.open).toBe(false);
    expect(changed).toHaveBeenCalled();
    resolve(ok(late));
    await opening;
    expect(flow.step.name).toBe('identity');
    // The terminal that arrived after Cancel is closed at once, never shown.
    expect(lateClose).toHaveBeenCalled();
  });

  it('shows errors and does not advance', async () => {
    const { port } = ports({
      create: vi.fn(async () => ({
        status: 'error' as const,
        error: { kind: 'storage' as const, code: 'databaseUnavailable', message: 'db down' },
      })),
    });
    const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
    flow.start([]);
    await flow.continue();
    expect(flow.step.name).toBe('identity');
    expect(flow.error?.code).toBe('databaseUnavailable');
    flow.label = '';
    await flow.continue();
    expect(port.create).toHaveBeenCalledTimes(1);
  });
});

describe('signing in again to the default login (session-runtime.md, finding 15)', () => {
  it('asks first when the view says it replaces the system login', async () => {
    const { AccountsStore } = await import('$lib/stores/accounts.svelte');
    const { notConnected } = await import('$lib/runtime');
    const { port } = ports();
    const rt = { ...notConnected, available: true, profiles: port };
    const store = new AccountsStore(
      () => rt,
      { profiles: [], reloadProfiles: async () => {} },
      { push: vi.fn() } as never,
      (key) => key,
    );
    const def = view('default', 'signedIn', { isDefault: true, reloginReplacesSystemLogin: true });
    store.signInAgain(def);
    expect(store.reloginConfirm).toBe(def);
    expect(store.flow.open).toBe(false);
    store.cancelSignInAgain();
    expect(store.reloginConfirm).toBeNull();
    store.signInAgain(def);
    store.confirmSignInAgain();
    expect(store.reloginConfirm).toBeNull();
    expect(store.flow.open).toBe(true);
    // Another profile opens the sign-in at once.
    const other = new AccountsStore(
      () => rt,
      { profiles: [], reloadProfiles: async () => {} },
      { push: vi.fn() } as never,
      (key) => key,
    );
    other.signInAgain(view('ab12cd34', 'signedOut'));
    expect(other.reloginConfirm).toBeNull();
    expect(other.flow.open).toBe(true);
  });
});
