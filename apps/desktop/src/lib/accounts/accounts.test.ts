import { describe, expect, it, vi } from 'vitest';
import type { ProfilePort, SignInHandle } from '$lib/runtime/ports';
import { BufferedTerminal } from '$lib/runtime/terminal';
import type { DefaultLoginView, ProfileView, Result, SignInEvent } from '$lib/runtime/types';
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
  const handle: SignInHandle = { cancel: vi.fn() };
  const signInEvents: { emit: (event: SignInEvent) => void } = { emit: () => {} };
  const port: ProfilePort = {
    list: vi.fn(async () => ok([])),
    signIn: vi.fn(async (_id: string, onEvent: (event: SignInEvent) => void) => {
      signInEvents.emit = onEvent;
      return ok(handle);
    }),
    signInAttach: vi.fn(async (_id: string, onEvent: (event: SignInEvent) => void) => {
      signInEvents.emit = onEvent;
      return ok(handle);
    }),
    loginMode: vi.fn(async () => ok<'browser' | 'console' | null>('browser')),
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
    models: vi.fn(async () => ok([])),
    accountSettings: vi.fn(async () => ok({ rules: [], projectDefaults: [] })),
    setProjectDefault: vi.fn(async () => ok({ rules: [], projectDefaults: [] })),
    setRules: vi.fn(async () => ok({ rules: [], projectDefaults: [] })),
    setKind: vi.fn(async () => ok(view('x', 'signedIn'))),
    setFeature: vi.fn(async () => ok(view('x', 'signedIn'))),
    ...over,
  };
  return { port, terminal, closeSpy, handle, signInEvents };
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

describe('AddAccountFlow (ui-sessions.md 1, chat-structured.md 6)', () => {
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

  it('creates the profile and starts the browser sign-in on the same click', async () => {
    const { port, handle, signInEvents } = ports();
    const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
    flow.start([]);
    flow.label = '  Client  ';
    await flow.continue();
    expect(port.create).toHaveBeenCalledWith('Client', ACCOUNT_COLORS[0]);
    expect(port.signIn).toHaveBeenCalledWith('new12345', expect.any(Function));
    expect(flow.step).toMatchObject({ name: 'signIn', mode: 'browser', handle });
    // No console unless the user asks for one.
    expect(port.loginStart).not.toHaveBeenCalled();
    signInEvents.emit({ type: 'exited', exitCode: 0 });
    expect(flow.step).toMatchObject({ name: 'signIn', ended: true, handle: null });
    signInEvents.emit({ type: 'signIn', profile: view('new12345', 'signedIn') });
    expect(flow.step).toMatchObject({ name: 'result', adopted: false, profile: { signIn: 'signedIn' } });
  });

  it('opens the console only on the click, also when the CLI asks for one', async () => {
    const { port, handle, signInEvents, terminal, closeSpy } = ports();
    const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
    flow.start([]);
    await flow.continue();
    // The login ends without a sign-in: the console is offered, not opened.
    signInEvents.emit({ type: 'exited', exitCode: 1 });
    signInEvents.emit({ type: 'signIn', profile: view('new12345', 'needsSignIn') });
    expect(flow.step).toMatchObject({ name: 'signIn', mode: 'browser', needsConsole: true, ended: true });
    expect(port.loginStart).not.toHaveBeenCalled();
    flow.openConsole();
    // The browser login had ended already: nothing to cancel.
    expect(handle.cancel).not.toHaveBeenCalled();
    expect(flow.step).toMatchObject({ name: 'signIn', mode: 'console', terminal: null });
    await flow.openTerminal({ cols: 100, rows: 30 });
    expect(port.loginStart).toHaveBeenCalledWith('new12345', { cols: 100, rows: 30 });
    expect(flow.step).toMatchObject({ name: 'signIn', terminal });
    // A second open does nothing while a terminal is there.
    await flow.openTerminal({ cols: 100, rows: 30 });
    expect(port.loginStart).toHaveBeenCalledTimes(1);
    await flow.checkSignIn();
    expect(port.checkSignIn).toHaveBeenCalledWith('new12345', null);
    expect(flow.step).toMatchObject({ name: 'result' });
    expect(closeSpy).toHaveBeenCalled();
    expect(terminal.closed).toBe(true);
  });

  it('ends a running browser sign-in when the user opens the console', async () => {
    const { port, handle } = ports();
    const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
    flow.start([]);
    await flow.continue();
    flow.openConsole();
    expect(handle.cancel).toHaveBeenCalled();
    expect(flow.step).toMatchObject({ name: 'signIn', mode: 'console' });
  });

  it('offers the console when the runtime has no browser sign-in', async () => {
    const { port } = ports({
      signIn: vi.fn(async () => ({
        status: 'error' as const,
        error: { kind: 'unavailable' as const, code: 'notSupported', message: 'no' },
      })),
    });
    const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
    flow.start([]);
    await flow.continue();
    expect(flow.step).toMatchObject({ name: 'signIn', mode: 'browser', needsConsole: true });
    expect(flow.error).toBeNull();
  });

  it('joins a browser sign-in that is still open after a reload', async () => {
    const { port, handle } = ports();
    const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
    flow.startSignIn(view('new12345', 'needsSignIn', { loginTerminal: 'login-3' }));
    await flush();
    expect(port.loginMode).toHaveBeenCalledWith('login-3');
    expect(port.signInAttach).toHaveBeenCalledWith('login-3', expect.any(Function));
    expect(port.signIn).not.toHaveBeenCalled();
    expect(flow.step).toMatchObject({ name: 'signIn', mode: 'browser', handle, reattached: true });
  });

  it('continues a console sign-in that is still open instead of starting another', async () => {
    const { port, terminal } = ports({
      loginMode: vi.fn(async () => ok<'browser' | 'console' | null>('console')),
    });
    const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
    flow.startSignIn(view('new12345', 'needsSignIn', { loginTerminal: 'login-7' }));
    await flush();
    expect(port.signIn).not.toHaveBeenCalled();
    await flow.openTerminal({ cols: 80, rows: 24 });
    expect(port.loginAttach).toHaveBeenCalledWith('login-7');
    expect(port.loginStart).not.toHaveBeenCalled();
    expect(flow.step).toMatchObject({ name: 'signIn', mode: 'console', terminal });
  });

  it('stays on the sign-in step while not signed in yet', async () => {
    const { port } = ports({ checkSignIn: vi.fn(async () => ok(view('new12345', 'needsSignIn'))) });
    const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
    flow.start([]);
    await flow.continue();
    await flow.checkSignIn();
    expect(flow.step).toMatchObject({ name: 'signIn', mode: 'browser', notYet: true });
  });

  it('takes the console result and tries again the same way', async () => {
    const { port } = ports();
    const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
    flow.start([]);
    await flow.continue();
    flow.openConsole();
    await flow.openTerminal({ cols: 80, rows: 24 });
    flow.onTerminalEvent({ type: 'exited', exitCode: 0 });
    expect(flow.step).toMatchObject({ name: 'signIn', ended: true });
    flow.onTerminalEvent({ type: 'signIn', profile: view('new12345', 'mismatch', { message: 'Console' }) });
    expect(flow.step).toMatchObject({ name: 'result' });
    flow.tryAgain();
    expect(flow.step).toMatchObject({ name: 'signIn', mode: 'console', terminal: null, ended: false });
    expect(port.signIn).toHaveBeenCalledTimes(1);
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
    await flush();
    await flow.checkSignIn();
    expect(checkSignIn).toHaveBeenLastCalledWith('new12345', null);
    expect(flow.step).toMatchObject({ name: 'result' });
    await flow.acceptNewIdentity();
    expect(checkSignIn).toHaveBeenLastCalledWith('new12345', { view: changedView });
    expect(flow.step).toMatchObject({ name: 'result', profile: { signIn: 'signedIn' } });
  });

  it('cancel ends the sign-in, even one that starts late', async () => {
    let resolveBrowser: (r: Result<SignInHandle>) => void = () => {};
    const late: SignInHandle = { cancel: vi.fn() };
    const { port } = ports({
      signIn: vi.fn(() => new Promise<Result<SignInHandle>>((r) => (resolveBrowser = r))),
    });
    const flow = new AddAccountFlow(() => port, { changed: vi.fn() });
    flow.start([]);
    const continuing = flow.continue();
    await flush();
    flow.cancel();
    expect(flow.open).toBe(false);
    resolveBrowser(ok(late));
    await continuing;
    expect(flow.step.name).toBe('identity');
    expect(late.cancel).toHaveBeenCalled();
  });

  it('cancel closes a console that arrives late', async () => {
    let resolve: (r: Result<BufferedTerminal>) => void = () => {};
    const lateTerminal = new BufferedTerminal({ write: vi.fn(), resize: vi.fn(), close: vi.fn() });
    const lateClose = vi.spyOn(lateTerminal, 'close');
    const { port } = ports({
      loginStart: vi.fn(() => new Promise<Result<BufferedTerminal>>((r) => (resolve = r))),
    });
    const changed = vi.fn();
    const flow = new AddAccountFlow(() => port, { changed });
    flow.start([]);
    await flow.continue();
    flow.openConsole();
    const opening = flow.openTerminal({ cols: 80, rows: 24 });
    flow.cancel();
    expect(changed).toHaveBeenCalled();
    resolve(ok(lateTerminal));
    await opening;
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

describe('"Show Claude’s checklist" per account (W3-01c, D7 (3))', () => {
  it('is off by default and set only by the user’s switch, for that account', async () => {
    const { AccountsStore } = await import('$lib/stores/accounts.svelte');
    const { notConnected } = await import('$lib/runtime');
    const work = view('ab12cd34', 'signedIn');
    const home = view('cd34ef56', 'signedIn');
    expect(work.features.checklist).toBe(false);
    const setFeature = vi.fn(async (id: string, _feature: 'checklist', on: boolean) =>
      ok({ ...(id === work.profile.id ? work : home), features: { checklist: on } }),
    );
    const { port } = ports({ list: vi.fn(async () => ok([work, home])), setFeature });
    const rt = { ...notConnected, available: true, profiles: port };
    const push = vi.fn();
    const store = new AccountsStore(
      () => rt,
      { profiles: [], reloadProfiles: async () => {} },
      { push } as never,
      (key) => key,
    );
    await store.loadViews();
    expect(setFeature).not.toHaveBeenCalled();
    expect(await store.setFeature('ab12cd34', 'checklist', true)).toBe(true);
    expect(setFeature).toHaveBeenCalledWith('ab12cd34', 'checklist', true);
    expect(store.view('ab12cd34')?.features.checklist).toBe(true);
    expect(store.view('cd34ef56')?.features.checklist).toBe(false);
    // A refusal keeps the list as it was and says why.
    setFeature.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'profileRemoved', message: 'the profile was removed' },
    } as never);
    expect(await store.setFeature('cd34ef56', 'checklist', true)).toBe(false);
    expect(store.view('cd34ef56')?.features.checklist).toBe(false);
    expect(push).toHaveBeenCalledWith('error', 'account.error.feature');
  });
});
