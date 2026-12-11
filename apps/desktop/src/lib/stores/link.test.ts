// Linking an account and signing one in again, as the UI drives them:
// no account exists before the core says `linked`; Cancel at every step leaves nothing; what comes
// late belongs to no later sign-in; a reloaded window finds the link that runs.
import { describe, expect, it, vi } from 'vitest';
import { notConnected } from '$lib/runtime';
import type { LinkRun, Runtime, SignInHandler, SignInMode, SignInRun } from '$lib/runtime/ports';
import type { AccountLook, LinkEnd, PendingLinkView, ProfileView, Result } from '$lib/runtime/types';
import { AVATAR_COLORS } from '@monolith/design-system/identity';
import { LinkStore } from './link.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const refused = (code: string): Result<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message: `refused: ${code}` },
});
const view = (id: string, over: Partial<ProfileView> = {}) =>
  ({
    profile: { id, label: id },
    signIn: 'signedIn',
    wrongKind: false,
    message: null,
    ...over,
  }) as ProfileView;

interface Started {
  kind: 'link' | 'retry' | 'again';
  label: string;
  mode: SignInMode;
  on: SignInHandler;
  run: SignInRun & { cancelled: boolean };
}

function world(over: Partial<Runtime['profiles']> = {}) {
  const started: Started[] = [];
  const cancelled: string[] = [];
  const done: [string, boolean][] = [];
  let status: PendingLinkView | null = null;
  let links = 0;
  const run = (kind: Started['kind'], label: string, mode: SignInMode, on: SignInHandler) => {
    const own = { terminal: null, cancelled: false, cancel: () => (own.cancelled = true) };
    started.push({ kind, label, mode, on, run: own });
    return own;
  };
  const profiles = {
    ...notConnected.profiles,
    linkStart: vi.fn(async (label: string, _look: AccountLook, mode: SignInMode, on: SignInHandler) =>
      ok<LinkRun>({ ...run('link', label, mode, on), linkId: `link-${++links}` }),
    ),
    linkRetry: vi.fn(async (linkId: string, mode: SignInMode, on: SignInHandler) =>
      ok<LinkRun>({ ...run('retry', linkId, mode, on), linkId }),
    ),
    linkCancel: vi.fn(async (linkId: string) => {
      cancelled.push(linkId);
      return ok(null);
    }),
    linkStatus: vi.fn(async () => ok(status)),
    signIn: vi.fn(async (id: string, mode: SignInMode, _stop: boolean, on: SignInHandler) =>
      ok(run('again', id, mode, on)),
    ),
    signInAttach: vi.fn(async (terminalId: string, on: SignInHandler) =>
      ok(run('again', terminalId, { mode: 'browser' }, on)),
    ),
    ...over,
  };
  const rt: Runtime = { ...notConnected, available: true, profiles };
  const changed = vi.fn(async () => {});
  const later: [string, string][] = [];
  const store = new LinkStore({
    rt: () => rt,
    labels: () => ['Claude Personal'],
    colors: () => ['#8457C9'],
    view: () => undefined,
    changed,
    done: (id, linked) => void done.push([id, linked]),
    cleanupLater: (label, reason) => void later.push([label, reason]),
  });
  return {
    store,
    profiles,
    started,
    cancelled,
    done,
    changed,
    later,
    setStatus: (s: PendingLinkView | null) => (status = s),
    last: () => started.at(-1) as Started,
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('linking an account', () => {
  it('suggests a free name, checks it, and starts the CLI’s sign-in on the click', async () => {
    const w = world();
    w.store.open();
    expect(w.store.kind).toBe('link');
    expect(w.store.label).toBe('Claude Work');
    w.store.edit('  ');
    expect(w.store.problem).toBe('empty');
    await w.store.signIn();
    expect(w.profiles.linkStart).not.toHaveBeenCalled();
    w.store.edit('claude personal');
    expect(w.store.problem).toBe('taken');
    w.store.edit(' Claude Side ');
    expect(w.store.problem).toBeNull();
    await w.store.signIn();
    expect(w.profiles.linkStart).toHaveBeenCalledWith(
      'Claude Side',
      // The colour the core would give it next, and its letter.
      { color: AVATAR_COLORS[1], glyph: 'initial', emoji: null, letters: null },
      { mode: 'browser' },
      expect.any(Function),
    );
    expect(w.store.state).toBe('browser');
    expect(w.store.running).toBe(true);
  });

  it('links the account in the colour and with the sign the form chose', async () => {
    const w = world();
    w.store.open();
    w.store.restyle({ glyph: 'rocket' });
    w.store.restyle({ color: AVATAR_COLORS[4] });
    expect(w.store.look).toEqual({ color: AVATAR_COLORS[4], glyph: 'rocket', emoji: null, letters: null });
    await w.store.signIn();
    expect(vi.mocked(w.profiles.linkStart).mock.calls[0]?.[1]).toEqual({
      color: AVATAR_COLORS[4],
      glyph: 'rocket',
      emoji: null,
      letters: null,
    });
    // Once the sign-in runs the look is what was sent.
    w.store.restyle({ glyph: 'moon' });
    expect(w.store.look.glyph).toBe('rocket');
    // A new form starts over.
    w.store.cancel();
    w.store.open();
    expect(w.store.look).toEqual({ color: AVATAR_COLORS[1], glyph: 'initial', emoji: null, letters: null });
  });

  it('is an account only once the core says so, and then shows it', async () => {
    const w = world();
    const then = vi.fn();
    w.store.open(then);
    await w.store.signIn();
    w.last().on({ type: 'exited', exitCode: 0 });
    expect(w.store.state).toBe('checking');
    expect(w.done).toEqual([]);
    w.last().on({ type: 'linked', profile: view('new1') });
    await flush();
    expect(w.changed).toHaveBeenCalled();
    expect(then).toHaveBeenCalledWith('new1');
    expect(w.done).toEqual([['new1', true]]);
    expect(w.store.kind).toBeNull();
  });

  it('says how it ended, and tries again in the same link the same way', async () => {
    const ends: [LinkEnd, string][] = [
      ['notFinished', 'notFinished'],
      ['wrongKind', 'wrongKind'],
      ['refused', 'refused'],
      ['failed', 'failed'],
    ];
    for (const [code, state] of ends) {
      const w = world();
      w.store.open();
      await w.store.signIn();
      w.last().on({ type: 'exited', exitCode: 1 });
      w.last().on({ type: 'linkEnded', code, message: code === 'failed' ? 'no JSON' : null });
      expect(w.store.state).toBe(state);
      expect(w.store.running).toBe(false);
      if (code === 'failed') expect(w.store.message).toBe('no JSON');
      await w.store.tryAgain();
      expect(w.profiles.linkRetry).toHaveBeenCalledWith('link-1', { mode: 'browser' }, expect.any(Function));
      expect(w.store.state).toBe('browser');
    }
  });

  it('a name the core refuses goes back to the form', async () => {
    const w = world({ linkStart: vi.fn(async () => refused('labelTaken')) });
    w.store.open();
    await w.store.signIn();
    expect(w.store.state).toBe('form');
    expect(w.store.problem).toBe('taken');
    w.store.edit('Claude 3');
    expect(w.store.problem).toBeNull();
  });

  it('a program that is not there is said, nothing was made', async () => {
    const w = world({ linkStart: vi.fn(async () => refused('programMissing')) });
    w.store.open();
    await w.store.signIn();
    expect(w.store.state).toBe('failed');
    await w.store.tryAgain();
    expect(w.profiles.linkStart).toHaveBeenCalledTimes(2);
    expect(w.profiles.linkRetry).not.toHaveBeenCalled();
  });

  it('Cancel at every step leaves nothing, and late answers change nothing', async () => {
    // In the form: nothing was made, nothing to cancel.
    let w = world();
    w.store.open();
    w.store.cancel();
    expect(w.cancelled).toEqual([]);
    expect(w.store.kind).toBeNull();

    // Before it was asked for: nothing is made.
    w = world();
    w.store.open();
    const early = w.store.signIn();
    w.store.cancel();
    await early;
    expect(w.profiles.linkStart).not.toHaveBeenCalled();

    // While the core makes it: the link that comes is cancelled at once.
    let made: (run: Result<LinkRun>) => void = () => {};
    w = world({ linkStart: vi.fn(() => new Promise<Result<LinkRun>>((resolve) => (made = resolve))) });
    w.store.open();
    const starting = w.store.signIn();
    await flush();
    w.store.cancel();
    made(ok({ terminal: null, cancel: () => {}, linkId: 'link-1' }));
    await starting;
    await flush();
    expect(w.cancelled).toEqual(['link-1']);
    expect(w.store.kind).toBeNull();

    // In the browser, while checking, after an end: the core is told.
    for (const step of ['browser', 'checking', 'ended'] as const) {
      w = world();
      w.store.open();
      await w.store.signIn();
      const signIn = w.last();
      if (step !== 'browser') signIn.on({ type: 'exited', exitCode: 0 });
      if (step === 'ended') signIn.on({ type: 'linkEnded', code: 'notFinished', message: null });
      w.store.cancel();
      await flush();
      expect(w.cancelled, step).toEqual(['link-1']);
      // What the core says late belongs to nothing any more.
      signIn.on({ type: 'linkEnded', code: 'failed', message: 'late' });
      signIn.on({ type: 'linked', profile: view('late') });
      await flush();
      expect(w.store.kind, step).toBeNull();
      expect(w.done, step).toEqual([]);
    }

    // A new link waits for the cancel before it, and is not the old one.
    w = world();
    w.store.open();
    await w.store.signIn();
    const old = w.last();
    w.store.cancel();
    w.store.open();
    await w.store.signIn();
    old.on({ type: 'linkEnded', code: 'failed', message: 'late' });
    expect(w.store.state).toBe('browser');
    expect(w.later).toEqual([]);
  });

  it('a cancel the core cannot clean up now is said, with the name and the reason', async () => {
    const w = world({ linkCancel: vi.fn(async () => refused('linkCleanupLater')) });
    w.store.open();
    w.store.edit(' Claude Side ');
    await w.store.signIn();
    w.store.cancel();
    await flush();
    expect(w.later).toEqual([['Claude Side', 'refused: linkCleanupLater']]);
    expect(w.changed).toHaveBeenCalled();
    expect(w.store.kind).toBeNull();

    // Cancelled while the core made it: the same.
    let made: (run: Result<LinkRun>) => void = () => {};
    const early = world({
      linkStart: vi.fn(() => new Promise<Result<LinkRun>>((resolve) => (made = resolve))),
      linkCancel: vi.fn(async () => refused('linkCleanupLater')),
    });
    early.store.open();
    const starting = early.store.signIn();
    await flush();
    early.store.cancel();
    made(ok({ terminal: null, cancel: () => {}, linkId: 'link-1' }));
    await starting;
    await flush();
    expect(early.later).toEqual([['Claude Work', 'refused: linkCleanupLater']]);

    // Any other answer says nothing more.
    const gone = world({ linkCancel: vi.fn(async () => refused('noLink')) });
    gone.store.open();
    await gone.store.signIn();
    gone.store.cancel();
    await flush();
    expect(gone.later).toEqual([]);
  });

  it('“Open again” and “Use a console” start over in the same link; the console starts once', async () => {
    const w = world();
    w.store.open();
    await w.store.signIn();
    const first = w.last();
    await w.store.openAgain();
    expect(w.profiles.linkRetry).toHaveBeenLastCalledWith(
      'link-1',
      { mode: 'browser' },
      expect.any(Function),
    );
    // The one before ends in the core; its end is not this one's.
    first.on({ type: 'linkEnded', code: 'notFinished', message: null });
    expect(w.store.state).toBe('browser');
    w.store.askConsole();
    expect(w.store.state).toBe('console');
    const a = w.store.useConsole({ cols: 90, rows: 30 });
    const b = w.store.useConsole({ cols: 90, rows: 30 });
    await Promise.all([a, b]);
    expect(w.profiles.linkRetry).toHaveBeenCalledTimes(2);
    expect(w.profiles.linkRetry).toHaveBeenLastCalledWith(
      'link-1',
      { mode: 'console', cols: 90, rows: 30 },
      expect.any(Function),
    );
  });

  it('after a reload the link that runs is on screen again', async () => {
    const w = world();
    w.setStatus({
      linkId: 'link-7',
      label: 'Claude Side',
      phase: 'browser',
      terminalId: 'lt-3',
      end: null,
      message: null,
    });
    await w.store.resume();
    expect([w.store.kind, w.store.label, w.store.state]).toEqual(['link', 'Claude Side', 'browser']);
    expect(w.profiles.signInAttach).toHaveBeenCalledWith('lt-3', expect.any(Function));
    w.last().on({ type: 'linked', profile: view('new7') });
    await flush();
    expect(w.done).toEqual([['new7', true]]);

    const ended = world();
    ended.setStatus({
      linkId: 'link-8',
      label: 'X',
      phase: 'ended',
      terminalId: null,
      end: 'wrongKind',
      message: null,
    });
    await ended.store.resume();
    expect(ended.store.state).toBe('wrongKind');
    ended.store.cancel();
    await flush();
    expect(ended.cancelled).toEqual(['link-8']);
  });
});

describe('an account signs in again', () => {
  it('in the browser, and the check says what is the matter', async () => {
    const w = world();
    w.store.again('acc1', 'card', true);
    await flush();
    expect(w.profiles.signIn).toHaveBeenCalledWith('acc1', { mode: 'browser' }, true, expect.any(Function));
    expect([w.store.kind, w.store.place, w.store.busy('acc1')]).toEqual(['again', 'card', true]);
    w.last().on({ type: 'exited', exitCode: 0 });
    w.last().on({ type: 'signIn', profile: view('acc1', { signIn: 'mismatch', wrongKind: true }) });
    await flush();
    expect(w.store.state).toBe('wrongKind');
    await w.store.tryAgain();
    w.last().on({ type: 'signIn', profile: view('acc1') });
    await flush();
    expect(w.store.kind).toBeNull();
    expect(w.done).toEqual([['acc1', false]]);
  });

  it('says what a failure came to: a check that could not run, or a sign-in that cannot be used', async () => {
    const w = world();
    w.store.again('acc1', 'card');
    await flush();
    w.last().on({ type: 'exited', exitCode: 0 });
    w.last().on({ type: 'linkEnded', code: 'failed', message: 'Claude Code did not answer in time' });
    expect([w.store.state, w.store.failure, w.store.message]).toEqual([
      'failed',
      'check',
      'Claude Code did not answer in time',
    ]);
    await w.store.tryAgain();
    expect(w.store.failure).toBeNull();
    w.last().on({ type: 'signIn', profile: view('acc1', { signIn: 'mismatch', message: 'another folder' }) });
    await flush();
    expect([w.store.state, w.store.failure, w.store.message]).toEqual([
      'failed',
      'unusable',
      'another folder',
    ]);

    // A sign-in that did not start says its reason alone, as a link's failure does.
    const refusedStart = world({ signIn: vi.fn(async () => refused('mcpSignInRunning')) });
    refusedStart.store.again('acc1');
    await flush();
    expect([refusedStart.store.state, refusedStart.store.failure]).toEqual(['failed', null]);
    const linked = world();
    linked.store.open();
    await linked.store.signIn();
    linked.last().on({ type: 'linkEnded', code: 'failed', message: 'no JSON' });
    expect([linked.store.state, linked.store.failure]).toEqual(['failed', null]);
  });

  it('one at a time: another one asked for brings the running one forward', async () => {
    const w = world();
    w.store.again('acc1', 'card');
    await flush();
    w.store.again('acc2', 'card');
    expect([w.store.account, w.store.place]).toEqual(['acc1', 'dialog']);
    expect(w.profiles.signIn).toHaveBeenCalledTimes(1);
    w.store.cancel();
    expect(w.last().run.cancelled).toBe(true);
  });

  it('“Link account” while it runs brings it forward and ends nothing; once it ended, the form', async () => {
    const w = world();
    w.store.again('acc1', 'card');
    await flush();
    const signIn = w.last();
    w.store.open();
    expect([w.store.kind, w.store.account, w.store.place]).toEqual(['again', 'acc1', 'dialog']);
    expect(signIn.run.cancelled).toBe(false);
    signIn.on({ type: 'exited', exitCode: 1 });
    signIn.on({ type: 'signIn', profile: view('acc1', { signIn: 'signedOut' }) });
    await flush();
    expect(w.store.state).toBe('notFinished');
    w.store.open();
    expect([w.store.kind, w.store.label]).toEqual(['link', 'Claude Work']);
  });

  it('waits for the sign-in before it in the core, a little', async () => {
    let calls = 0;
    const w = world({
      signIn: vi.fn(async (_id: string, mode: SignInMode, _s: boolean, on: SignInHandler) => {
        calls += 1;
        return calls === 1
          ? refused('signInRunning')
          : ok({ terminal: null, cancel: () => on({ type: 'exited', exitCode: null }) });
      }),
    });
    vi.useFakeTimers();
    try {
      w.store.again('acc1');
      await vi.advanceTimersByTimeAsync(300);
    } finally {
      vi.useRealTimers();
    }
    expect(calls).toBe(2);
    expect(w.store.state).toBe('browser');
  });
});
