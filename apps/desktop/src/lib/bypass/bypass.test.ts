// Bypass permissions in a chat, in any folder, UI side. The rules for the mode menu's row,
// the opt-in question's text, the events, the sub-store (the opt-in changes only on
// its clicks).

import { describe, expect, it, vi } from 'vitest';
import { chatEvent } from '$lib/chat/events';
import homeSource from '$lib/components/NewChat.svelte?raw';
import confirmSource from '$lib/components/bypass/BypassConfirm.svelte?raw';
import menuSource from '$lib/components/composer/PermissionMenu.svelte?raw';
import { en } from '$lib/i18n/en';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import {
  BYPASS_MODE,
  type ApplyOutcome,
  type BypassResult,
  type PolicyView,
  type Result,
  type SessionEvent,
} from '$lib/runtime/types';
import { liveBypass } from '$lib/stores/bypass.svelte';
import { LiveSession, SessionsStore } from '$lib/stores/sessions.svelte';
import { HomeStore } from '$lib/stores/home.svelte';
import type { SessionsContext } from '$lib/stores/sessionParts';
import { BLOCK_TEXT, bypassBlock, bypassRow, isBypassChat, planHint, shownMode } from './model';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const ev = (seq: number, kind: string, payload: Record<string, Value> = {}): SessionEvent => ({
  seq,
  ts: seq,
  sessionId: 's1',
  turnId: null,
  itemId: null,
  kind: { type: 'other', value: kind } as SessionEvent['kind'],
  payload,
  source: 'app',
  raw: null,
});
const policyView = (effect: PolicyView['keys'][number]['effect']): PolicyView => ({
  profileId: 'a1',
  projectId: null,
  keys: [
    {
      key: 'permissions.disableBypassPermissionsMode',
      source: { kind: 'userSettings', location: 'settings.json' },
      effect,
    },
  ],
  notes: [],
  mayApplyUnknown: false,
});

describe('the Bypass row', () => {
  const facts = { removed: false, views: [] };

  it('is offered in any folder, but not for a removed worktree or under policy', () => {
    // The user's decision of 2026-11-24: a chat in the project's own folder too.
    expect(bypassBlock(facts)).toBeNull();
    expect(bypassBlock({ ...facts, removed: true })).toBe('worktreeRemoved');
    expect(bypassBlock({ ...facts, views: [null, policyView('bypassUnavailable')] })).toBe('policy');
    // disableAutoMode turns Auto off, not Bypass.
    expect(bypassBlock({ ...facts, views: [policyView('autoUnavailable')] })).toBeNull();
    expect(Object.keys(BLOCK_TEXT)).not.toContain('notWorktree');
    expect(Object.keys(en)).not.toContain('bypass.off.notWorktree');
    expect(en[BLOCK_TEXT.policy]).toBe('Set by your organization');
    expect(en[BLOCK_TEXT.worktreeRemoved]).toBe('The worktree was removed');
  });

  it('sets up through the dialog, then offers the mode and its turn-off', () => {
    expect(bypassRow(null, false)).toEqual({ kind: 'setup' });
    expect(bypassRow(null, true)).toEqual({ kind: 'on' });
    expect(bypassRow('worktreeRemoved', false)).toEqual({
      kind: 'off',
      reason: 'worktreeRemoved',
      canTurnOff: false,
    });
    // An opted-in chat that policy now blocks can still turn its opt-in off.
    expect(bypassRow('policy', true)).toEqual({ kind: 'off', reason: 'policy', canTurnOff: true });
    expect(bypassRow('worktreeRemoved', true)).toMatchObject({ canTurnOff: false });
  });

  it('shows Bypass on the chip only while the row is on', () => {
    expect(shownMode(BYPASS_MODE, { kind: 'on' }, false)).toBe(BYPASS_MODE);
    expect(shownMode(BYPASS_MODE, { kind: 'setup' }, false)).toBe('default');
    expect(shownMode(BYPASS_MODE, { kind: 'off', reason: 'policy' }, false)).toBe('default');
    expect(shownMode('auto', { kind: 'on' }, true)).toBe('default');
    expect(shownMode('plan', { kind: 'on' }, true)).toBe('plan');
  });

  it('never says plan mode blocks edits while the chat is opted in', () => {
    expect(planHint(false)).toBe('mode.plan.hint');
    expect(en[planHint(true)]).toMatch(/edits still go through/);
    expect(en[planHint(true)]).not.toMatch(/changes nothing/);
  });

  it('marks a bypass chat from what this run saw, else from the listing', () => {
    expect(isBypassChat({ bypass: true })).toBe(true);
    expect(isBypassChat({ bypass: false })).toBe(false);
    expect(isBypassChat(undefined)).toBe(false);
    expect(isBypassChat({ bypass: true }, { known: false, optIn: false, mode: 'default' })).toBe(true);
    expect(isBypassChat({ bypass: true }, { known: true, optIn: false, mode: BYPASS_MODE })).toBe(false);
    expect(isBypassChat({ bypass: false }, { known: true, optIn: true, mode: BYPASS_MODE })).toBe(true);
    expect(isBypassChat({ bypass: false }, { known: true, optIn: true, mode: 'default' })).toBe(false);
  });
});

describe('the opt-in question', () => {
  it('asks the question, one line, Cancel and Turn on', () => {
    expect(en['bypass.dialog.title']).toBe('Bypass permissions in this chat?');
    expect(en['bypass.dialog.line']).toBe('Commands and edits go through without asking.');
    expect(en['bypass.dialog.confirm']).toBe('Turn on');
    // No list of what changes, and no line of when: the mode's plate says what the runtime did.
    expect(
      Object.keys(en)
        .filter((k) => k.startsWith('bypass.dialog.'))
        .sort(),
    ).toEqual(['bypass.dialog.confirm', 'bypass.dialog.error', 'bypass.dialog.line', 'bypass.dialog.title']);
  });

  it('is a panel at the plate that settles and starts on Cancel', () => {
    const src = confirmSource;
    // At the plate where Bypass was picked, over the composer, not a dialog over the page.
    expect(src).toContain('<Popover.Content');
    expect(src).toContain('over={() => pickerBox(anchor)}');
    expect(src).not.toMatch(/<Dialog|<ConfirmDialog/u);
    expect(src).toContain('<ShieldOff');
    expect(src).not.toMatch(/<ul|<li/u);
    // Cancel comes first: the panel's first control has the focus.
    expect(src.indexOf('data-safe')).toBeLessThan(src.search(/data-bypass-confirm\s*>/u));
    expect(src).toContain('new Gate(READ_MS)');
    // Until it settled Turn on takes no click, whatever the event says.
    expect(src).toMatch(/if \(gate\.armed && gate\.takes\(e\)\)/u);
    // No "don't ask again": the question comes every time the opt-in is turned on.
    expect(src.toLowerCase()).not.toMatch(/again\W*<\/(label|input)|dontask|remember|checkbox/);
  });

  it('New chat offers Bypass behind its own question, for the chat its Send starts', () => {
    const home = homeSource;
    const block = home.slice(
      home.indexOf('<PermissionMenu'),
      home.indexOf('/>', home.indexOf('<PermissionMenu')),
    );
    expect(block).toContain('{bypass}');
    expect(block).toMatch(/sessions\.bypass\.askDraft\(\(\) => home\.pickBypass\(project, account\)\)/u);
    expect(home).toContain('<BypassConfirm sessionId={null} anchor={modePlate} />');
    // The row follows the policy of the account and the project, as a chat's does.
    expect(home).toMatch(/bypassBlock\(\{ removed: false, views: \[policy\.view\(profileId, projectId\)/u);
    // Without a row the menu has no Bypass, and a pick of it opens the dialog unless opted in.
    expect(menuSource).toContain('bypass = null');
    expect(menuSource).toMatch(/\{#if bypass\}/u);
    expect(menuSource).toMatch(/else if \(bypass\?\.kind === 'setup'\) \{[^}]*onbypass\?\.\(\)/u);
    expect(Object.keys(en)).not.toContain('bypass.off.newChat');
  });
});

describe('bypass events', () => {
  it('reads the opt-in change, the replay marker and the launch', () => {
    expect(chatEvent(ev(1, 'bypassChanged', { optIn: true, restartAtNextMessage: true }))).toMatchObject({
      type: 'bypassChanged',
      optIn: true,
      restartAtNextMessage: true,
    });
    expect(chatEvent(ev(2, 'bypassChanged', { optIn: 'yes' }))).toMatchObject({ optIn: false });
    const done = chatEvent(
      ev(0, 'replayDone', {
        lastSeq: 3,
        running: false,
        options: { permissionMode: BYPASS_MODE },
        bypassOptIn: true,
      }),
    );
    expect(done).toMatchObject({
      type: 'replayDone',
      bypassOptIn: true,
      options: { permissionMode: BYPASS_MODE },
    });
    expect(chatEvent(ev(0, 'replayDone', { lastSeq: 3 }))).not.toHaveProperty('bypassOptIn');
    const started = { ...ev(4, 'x'), kind: { type: 'processStarted' } } as SessionEvent;
    expect(
      chatEvent({ ...started, payload: { bypass: { optIn: true, flag: false, blocked: 'policy' } } }),
    ).toMatchObject({
      bypass: { optIn: true, flag: false },
    });
    expect(chatEvent(started)).not.toHaveProperty('bypass');
  });
});

function setup(
  result: Result<BypassResult> = ok({ optIn: true, restartAtNextMessage: true, permissionMode: 'default' }),
) {
  let handler: EventsHandler = () => {};
  const setBypassOptIn = vi.fn(async () => result);
  const setPermissionMode = vi.fn(async () => ok<ApplyOutcome>({ applied: 'nextStart', options: null }));
  const rt: Runtime = {
    ...notConnected,
    available: true,
    // The replay ends with `replayDone`, as the desktop runtime's does.
    replayMarker: true,
    sessions: {
      ...notConnected.sessions,
      setBypassOptIn,
      setPermissionMode,
      attachEvents: vi.fn(async (_id, _after, onEvents) => {
        handler = onEvents;
        return ok(true);
      }),
    },
    interactions: { open: vi.fn(async () => ok([])), answer: vi.fn(async () => ok(null)) },
  };
  const hooks = {
    reloadSessions: vi.fn(async () => {}),
    patchSession: vi.fn(),
    projectOf: vi.fn(() => 'p1'),
  };
  const store = new SessionsStore(
    () => rt,
    hooks,
    (run) => void run,
  );
  return { store, setBypassOptIn, setPermissionMode, emit: (...batch: SessionEvent[]) => handler(batch) };
}

describe('New chat’s Bypass', () => {
  const ctx = (start = vi.fn(async () => ok({ sessionId: 'n1', setup: null }))) => {
    const session = new LiveSession('n1');
    const rt: Runtime = { ...notConnected, available: true, sessions: { ...notConnected.sessions, start } };
    const context = {
      rt: () => rt,
      ensure: () => session,
      setState: vi.fn(),
      send: vi.fn(async () => true),
      onEvents: vi.fn(),
      hooks: { reloadSessions: vi.fn(async () => {}) },
    } as unknown as SessionsContext;
    return { home: new HomeStore(context), start, session };
  };

  it('is the draft’s alone: turned on in its question, it holds across modes and ends with another project or account', () => {
    const { home } = ctx();
    const { store } = setup();
    store.bypass.askDraft(() => home.pickBypass('p1', 'a1'));
    expect(store.bypass.prompt).toMatchObject({ sessionId: null, busy: false });
    // Cancel changes nothing.
    store.bypass.cancel();
    expect(home.bypassIn('p1', 'a1')).toBe(false);
    store.bypass.askDraft(() => home.pickBypass('p1', 'a1'));
    void store.bypass.confirm();
    expect(store.bypass.prompt).toBeNull();
    expect(home.bypassIn('p1', 'a1')).toBe(true);
    expect(home.options.permissionMode).toBe(BYPASS_MODE);
    // Not for another place or account.
    expect(home.bypassIn('p2', 'a1')).toBe(false);
    expect(home.bypassIn('p1', 'a2')).toBe(false);
    // The account it was given for is the draft's now: what New chat would choose by itself may change.
    expect(home.pickFor('p1')).toBe('a1');
    // Another mode keeps it, and Bypass picked back does not ask again.
    home.pickMode('plan');
    expect(home.bypassIn('p1', 'a1')).toBe(true);
    home.pickMode(BYPASS_MODE);
    expect(home.bypassIn('p1', 'a1')).toBe(true);
    home.inProject('p2');
    expect(home.bypass).toBeNull();
    home.inProject('p1');
    home.pickBypass('p1', 'a1');
    home.pickAccount('a2', 'p1');
    expect(home.bypass).toBeNull();
  });

  it('starts the chat with its opt-in, once, and the next draft asks again', async () => {
    const { home, start, session } = ctx();
    home.pickBypass('p1', 'a1');
    home.editDraft('hello');
    const request = home.draftRequest('p1', 'a1', BYPASS_MODE);
    expect(request).toMatchObject({ bypass: true, options: { permissionMode: BYPASS_MODE } });
    await home.start(request);
    expect(start).toHaveBeenCalledWith('p1', 'a1', expect.anything(), expect.any(Function), null, null, true);
    expect(session.parts.bypass).toMatchObject({ known: true, optIn: true, restartPending: false });
    expect(home.bypass).toBeNull();
    expect(home.options.permissionMode).toBeNull();
    // Without the draft's opt-in there, Bypass is no start mode, and nothing asks for the flag.
    home.pickMode(BYPASS_MODE);
    home.editDraft('again');
    const plain = home.draftRequest('p1', 'a1', BYPASS_MODE);
    expect(plain.bypass).toBeUndefined();
    expect(plain.options.permissionMode).toBe('default');
  });
});

describe('New chat’s Bypass at Send (remark 1.1)', () => {
  const ctx = (start = vi.fn(async () => ok({ sessionId: 'n1', setup: null }))) => {
    const session = new LiveSession('n1');
    const rt: Runtime = { ...notConnected, available: true, sessions: { ...notConnected.sessions, start } };
    const context = {
      rt: () => rt,
      ensure: () => session,
      setState: vi.fn(),
      send: vi.fn(async () => true),
      onEvents: vi.fn(),
      hooks: { reloadSessions: vi.fn(async () => {}) },
    } as unknown as SessionsContext;
    return { home: new HomeStore(context), start, session };
  };

  it('starts the chat in Bypass under the account the question was answered for', async () => {
    const { home, start } = ctx();
    // Nothing picked: New chat shows a1 when Bypass is turned on, then would choose a2 by itself
    // (another chat of a2 became the latest). The draft keeps a1, and its opt-in holds there.
    home.pickBypass('p1', 'a1');
    expect(home.pickFor('p1')).toBe('a1');
    home.editDraft('hello');
    await home.start(home.draftRequest('p1', home.pickFor('p1') ?? 'a2', BYPASS_MODE));
    expect(start).toHaveBeenCalledWith(
      'p1',
      'a1',
      expect.objectContaining({ permissionMode: BYPASS_MODE }),
      expect.any(Function),
      null,
      null,
      true,
    );
  });

  it('starts with the opt-in in another mode picked after it, so its switches are instant', async () => {
    const { home, start, session } = ctx();
    home.pickBypass('p1', 'a1');
    home.pickMode('plan');
    home.editDraft('hello');
    const request = home.draftRequest('p1', 'a1', 'plan');
    expect(request).toMatchObject({ bypass: true, options: { permissionMode: 'plan' } });
    await home.start(request);
    expect(start).toHaveBeenCalledWith('p1', 'a1', expect.anything(), expect.any(Function), null, null, true);
    expect(session.parts.bypass).toMatchObject({ known: true, optIn: true });
  });

  it('learns the opt-in from its launch before the start answers', () => {
    const { store } = setup();
    const s = new LiveSession('n2');
    const started = chatEvent({
      ...ev(1, 'x'),
      sessionId: 'n2',
      kind: { type: 'processStarted' },
      payload: { bypass: { optIn: true, flag: true } },
    } as SessionEvent);
    if (!started) throw new Error('no event');
    store.bypass.onEvent(s, started);
    expect(s.parts.bypass).toMatchObject({ known: true, optIn: true, flag: true, restartPending: false });
  });
});

describe('a pick of Bypass whose restart waits (remark 1.2)', () => {
  it('stays the pick while the process at work reports the mode it still runs in', async () => {
    const { store, emit } = setup();
    await store.open('s1');
    const s = store.get('s1') as LiveSession;
    emit(ev(0, 'replayDone', { lastSeq: 0, running: true, bypassOptIn: true }));
    s.parts.bypass.restartPending = true;
    s.options = { ...s.options, permissionMode: BYPASS_MODE };
    emit(ev(1, 'permissionModeChanged', { permissionMode: 'default' }));
    expect(s.options.permissionMode).toBe(BYPASS_MODE);
    // Once the process with the flag runs, the CLI's reports count again.
    emit({
      ...ev(2, 'x'),
      kind: { type: 'processStarted' },
      payload: { bypass: { optIn: true, flag: true } },
    } as SessionEvent);
    expect(s.parts.bypass.restartPending).toBe(false);
    emit(ev(3, 'permissionModeChanged', { permissionMode: 'plan' }));
    expect(s.options.permissionMode).toBe('plan');
  });
});

describe('the bypass sub-store', () => {
  it('asks its question without reaching the runtime; Cancel changes nothing', () => {
    const { store, setBypassOptIn, setPermissionMode } = setup();
    store.bypass.ask('s1');
    expect(store.bypass.prompt).toMatchObject({ sessionId: 's1', busy: false });
    store.bypass.cancel();
    expect(store.bypass.prompt).toBeNull();
    expect(setBypassOptIn).not.toHaveBeenCalled();
    expect(setPermissionMode).not.toHaveBeenCalled();
  });

  it('"Turn on bypass" turns the opt-in on, then picks Bypass, as one click', async () => {
    const { store, setBypassOptIn, setPermissionMode } = setup();
    expect(await store.bypass.confirm()).toBe(false);
    expect(setBypassOptIn).not.toHaveBeenCalled();
    store.bypass.ask('s1');
    expect(await store.bypass.confirm()).toBe(true);
    expect(setBypassOptIn).toHaveBeenCalledWith('s1', true);
    expect(setPermissionMode).toHaveBeenCalledWith('s1', BYPASS_MODE);
    expect(setBypassOptIn.mock.invocationCallOrder[0]).toBeLessThan(
      setPermissionMode.mock.invocationCallOrder[0] ?? 0,
    );
    const s = store.get('s1') as LiveSession;
    expect(s.parts.bypass).toMatchObject({ known: true, optIn: true, restartPending: true });
    expect(s.options.permissionMode).toBe(BYPASS_MODE);
    expect(store.bypass.prompt).toBeNull();
  });

  it('a refusal brings the question back with the runtime text and picks nothing', async () => {
    const refusal: Result<BypassResult> = {
      status: 'error',
      error: {
        kind: 'refused',
        code: 'bypassUnavailable',
        message: 'Bypass permissions is turned off by policy',
      },
    };
    const { store, setPermissionMode } = setup(refusal);
    store.bypass.ask('s1');
    expect(await store.bypass.confirm()).toBe(false);
    expect(store.bypass.prompt?.error?.message).toBe('Bypass permissions is turned off by policy');
    expect(store.get('s1')?.actionError).toBeNull();
    expect(setPermissionMode).not.toHaveBeenCalled();
    expect(store.get('s1')?.parts.bypass.optIn).toBe(false);
  });

  it('turning it off leaves Bypass for the mode the runtime names', async () => {
    const { store, setBypassOptIn } = setup(
      ok({ optIn: false, restartAtNextMessage: true, permissionMode: 'default' }),
    );
    await store.open('s1');
    const s = store.get('s1') as LiveSession;
    s.parts.bypass.optIn = true;
    s.options = { ...s.options, permissionMode: BYPASS_MODE };
    expect(await store.bypass.turnOff('s1')).toBe(true);
    expect(setBypassOptIn).toHaveBeenCalledWith('s1', false);
    expect(s.parts.bypass.optIn).toBe(false);
    expect(s.options.permissionMode).toBe('default');
  });

  it('follows the replay, the change events and the launches; events never turn it on alone', async () => {
    const { store, emit, setBypassOptIn } = setup();
    await store.open('s1');
    const s = store.get('s1') as LiveSession;
    emit(ev(1, 'bypassChanged', { optIn: true, restartAtNextMessage: true }));
    // A replayed change says nothing about the process that runs now.
    expect(s.parts.bypass).toMatchObject({ known: true, optIn: true, restartPending: false });
    emit(
      ev(0, 'replayDone', {
        lastSeq: 1,
        running: true,
        options: { permissionMode: BYPASS_MODE },
        bypassOptIn: true,
      }),
    );
    expect(s.options.permissionMode).toBe(BYPASS_MODE);
    expect(liveBypass(s)).toEqual({ known: true, optIn: true, mode: BYPASS_MODE });
    emit(ev(2, 'bypassChanged', { optIn: false, restartAtNextMessage: true }));
    expect(s.parts.bypass).toMatchObject({ optIn: false, restartPending: true });
    const started = {
      ...ev(3, 'x'),
      kind: { type: 'processStarted' },
      payload: { bypass: { optIn: false, flag: false } },
    };
    emit(started as SessionEvent);
    expect(s.parts.bypass).toMatchObject({ restartPending: false, flag: false });
    // A reported Bypass is kept only while opted in.
    emit(ev(4, 'permissionModeChanged', { permissionMode: BYPASS_MODE }));
    expect(s.options.permissionMode).toBe(BYPASS_MODE);
    s.options = { ...s.options, permissionMode: 'default' };
    emit(ev(5, 'permissionModeChanged', { permissionMode: BYPASS_MODE }));
    expect(s.options.permissionMode).toBe('default');
    // A launch that could not use Bypass reports Manual, which replaces the pick.
    s.parts.bypass.optIn = true;
    s.options = { ...s.options, permissionMode: BYPASS_MODE };
    emit(ev(6, 'permissionModeChanged', { permissionMode: 'default', reason: 'bypassUnavailable' }));
    expect(s.options.permissionMode).toBe('default');
    expect(setBypassOptIn).not.toHaveBeenCalled();
  });
});
