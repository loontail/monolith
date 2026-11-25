// W3-03, W3-03b: Bypass permissions in a chat, in any folder, UI side. The rules for the mode menu's row and
// the badges, the opt-in dialog's text, the events, the sub-store (the opt-in changes only on
// its clicks) and the slots that show a bypass chat.

import type { Component } from 'svelte';
import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import { chatEvent } from '$lib/chat/events';
import homeSource from '$lib/components/Composer.svelte?raw';
import dialogSource from '$lib/components/bypass/BypassDialog.svelte?raw';
import chipsSource from '$lib/components/composer/OptionChips.svelte?raw';
import HeaderBypassBadge from '$lib/components/bypass/HeaderBypassBadge.svelte';
import SidebarBypassBadge from '$lib/components/bypass/SidebarBypassBadge.svelte';
import TitleBarBypassBadge from '$lib/components/bypass/TitleBarBypassBadge.svelte';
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
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { app, layout } from '$lib/stores';
import { liveBypass } from '$lib/stores/bypass.svelte';
import { LiveSession, SessionsStore } from '$lib/stores/sessions.svelte';
import { chat } from '$lib/testing';
import {
  BLOCK_TEXT,
  DIALOG_POINTS,
  DIALOG_RESTART,
  DIALOG_WORKTREE,
  bypassBlock,
  bypassRow,
  isBypassChat,
  planHint,
  shownMode,
} from './model';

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
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (component: Component<any>, props: Record<string, unknown> = {}) =>
  render(SlotHarness, { props: { component, props } }).body;

describe('the Bypass row (W3-03)', () => {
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
    expect(en[BLOCK_TEXT.policy]).toBe('Turned off by policy');
    expect(en[BLOCK_TEXT.worktreeRemoved]).toBe('This worktree was removed');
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
    expect(en[planHint(true)]).toMatch(/does not block edits/);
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

describe('the opt-in dialog (W3-03)', () => {
  const text = DIALOG_POINTS.map((k) => en[k]).join('\n');

  it('says what changes, each time, and carries the approvals sentence', () => {
    expect(text).toMatch(/change or delete anything in this folder and run any command, without asking/);
    expect(text).toMatch(/No prompts for edits, commands or network access/);
    for (const path of ['.git', '.claude', 'runtime plugin', '--settings']) expect(text).toContain(path);
    expect(text).toMatch(/not the container or virtual machine/);
    expect(text).toMatch(/Native Windows has no Bash sandbox/);
    expect(text).toMatch(/Plan mode stops blocking edits/);
    expect(text).toMatch(/Deny rules, ask rules and the actions Claude Code always asks about still ask/);
    expect(text).toMatch(/browser site approvals still apply/);
    // A worktree chat is recommended in one line, not required.
    expect(en[DIALOG_WORKTREE]).toMatch(/^Safer: a worktree chat works on a copy/);
    expect(en[DIALOG_WORKTREE].split('\n')).toHaveLength(1);
    expect(en[DIALOG_RESTART]).toBe(
      'Turning it on restarts the chat at your next message. Approvals you gave in this chat will be asked again.',
    );
  });

  it('is built from those texts, with Cancel focused first', () => {
    const src = dialogSource;
    expect(src).toContain('DIALOG_POINTS');
    expect(src).toContain('DIALOG_RESTART');
    // The recommendation only outside a worktree.
    expect(src).toMatch(/\{#if !inWorktree\}[\s\S]*DIALOG_WORKTREE/);
    expect(src).toMatch(/onOpenAutoFocus[\s\S]*cancel\?\.focus\(\)/);
    // No "don't ask again": the dialog opens every time the opt-in is turned on.
    expect(src.toLowerCase()).not.toMatch(/again\W*<\/(label|input)|dontask|remember/);
  });

  it('the home composer never offers Bypass: a new chat has no opt-in', () => {
    const home = homeSource;
    const block = home.slice(home.indexOf('<OptionChips'), home.indexOf('/>', home.indexOf('<OptionChips')));
    expect(block).not.toMatch(/bypass|onBypass/i);
    const chips = chipsSource;
    expect(chips).toContain("bypass = { kind: 'off', reason: 'newChat' }");
  });
});

describe('bypass events (W3-03)', () => {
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

describe('the bypass sub-store (W3-03)', () => {
  it('opens the dialog without reaching the runtime; Cancel changes nothing', () => {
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

  it('a refusal keeps the dialog open with the runtime text and picks nothing', async () => {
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

describe('the bypass badges (W3-03)', () => {
  it('render the shield-off glyph and the word, never colour alone', () => {
    const header = show(HeaderBypassBadge, {
      chat: chat('c1', 'p1', {}, 0, { bypass: true }),
      session: undefined,
    });
    expect(header).toContain('data-bypass-badge');
    expect(header).toContain('>Bypass<');
    expect(header).toContain('lucide-shield-off');
    expect(header).toContain('border-error');
    expect(show(HeaderBypassBadge, { chat: chat('c1', 'p1'), session: undefined })).not.toContain(
      'data-bypass-badge',
    );
    const row = show(SidebarBypassBadge, {
      item: chat('c2', 'p1', { title: 'Port pin' }, 0, { bypass: true }),
    });
    expect(row).toContain('Bypass permissions: Port pin');
    expect(show(SidebarBypassBadge, { item: chat('c3', 'p1') })).not.toContain('data-bypass-badge');
  });

  it('the title bar marks the open chat', () => {
    app.sessions = [chat('c4', 'p1', {}, 0, { bypass: true }), chat('c5', 'p1')];
    layout.showChat('c4', 'p1');
    expect(show(TitleBarBypassBadge)).toContain('data-bypass-badge');
    layout.showChat('c5', 'p1');
    expect(show(TitleBarBypassBadge)).not.toContain('data-bypass-badge');
    layout.dropChat('c5');
    app.sessions = [];
  });
});
