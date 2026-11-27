// The composer, its chips and the credits question (docs/design/redesign/chat.md 2.9, 2.10; W2-07a).
// Store-level tests with a stub runtime, and server renders of the components (what the markup
// holds, without a browser).
import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import { pasteAction, slashMenu } from '$lib/chat/composer';
import { TitleEdit } from '$lib/chat/titleEdit.svelte';
import { en } from '$lib/i18n/en';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import {
  DEFAULT_OPTIONS,
  type ApplyOutcome,
  type ChatOptions,
  type ChatSendResult,
  type ModelInfo,
  type Result,
  type SessionEvent,
} from '$lib/runtime/types';
import NewChat from '$lib/components/NewChat.svelte';
import ChatComposer from '$lib/components/chat/ChatComposer.svelte';
import SessionDetails from '$lib/components/chat/SessionDetails.svelte';
import ComposerNotice from '$lib/components/chat/dock/ComposerNotice.svelte';
import EffortMenu from '$lib/components/composer/EffortMenu.svelte';
import PermissionMenu from '$lib/components/composer/PermissionMenu.svelte';
import PromptBox from '$lib/components/composer/PromptBox.svelte';
import { sessions as appSessions } from '$lib/stores';
import { chipView } from '$lib/stores/options.svelte';
import { chatCommands, LiveSession, SessionsStore } from '$lib/stores/sessions.svelte';
import { UserItem } from '$lib/chat/timeline.svelte';
import { chat as listItem } from '$lib/testing';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import type { Component } from 'svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
/** A component in the app's providers (tooltips), rendered on the server. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (component: Component<any>, props: Record<string, unknown> = {}) =>
  render(SlotHarness, { props: { component, props } }).body;
const refused = (code: string, message: string): Result<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message },
});

let seq = 0;
function ev(
  kind: string,
  payload: Record<string, Value> = {},
  extra: Partial<SessionEvent> = {},
): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: 1_000 + seq,
    sessionId: 's1',
    turnId: null,
    itemId: null,
    kind: { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
    ...extra,
  };
}
const marker = (running: boolean, options: Value = null) =>
  ev('replayDone', { lastSeq: 0, running, options }, { seq: 0, source: 'app' });

const row = (value: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({
  value,
  resolvedModel: null,
  displayName: null,
  description: null,
  supportsEffort: true,
  supportedEffortLevels: ['low', 'medium', 'high'],
  supportsAdaptiveThinking: true,
  supportsFastMode: false,
  supportsAutoMode: true,
  ...extra,
});
/** A catalog whose Fable row does not mention credits at all. */
const catalog: ModelInfo[] = [
  row('default', { resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)' }),
  row('fable', { resolvedModel: 'claude-fable-5-2', displayName: 'Fable 5.2', description: 'Hardest tasks' }),
  row('opus', { resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5' }),
  row('haiku', { resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5' }),
];

const applied = (applied: 'now' | 'nextStart', options: ChatOptions | null = null): Result<ApplyOutcome> =>
  ok({ applied, options });

/** A runtime whose chat replays and then is `running` (or not), with stored `options`. */
function runtime(
  over: Partial<Runtime['sessions']> = {},
  opts: { running?: boolean; stored?: ChatOptions; marker?: boolean } = {},
) {
  let handler: EventsHandler = () => {};
  const rt: Runtime = {
    ...notConnected,
    available: true,
    replayMarker: true,
    sessions: {
      ...notConnected.sessions,
      attachEvents: vi.fn(async (_id, _after, onEvents) => {
        handler = onEvents;
        if (opts.marker !== false) onEvents([marker(opts.running ?? true, (opts.stored ?? null) as Value)]);
        return ok(opts.running ?? true);
      }),
      options: vi.fn(async () => ok(opts.stored ?? { ...DEFAULT_OPTIONS })),
      setModel: vi.fn(async () => applied('now')),
      setPermissionMode: vi.fn(async () => applied('now')),
      send: vi.fn(async (): Promise<Result<ChatSendResult>> =>
        ok({ queued: false, held: false, reason: null, itemId: null }),
      ),
      ...over,
    },
    interactions: { open: vi.fn(async () => ok([])), answer: vi.fn(async () => ok(null)) },
  };
  return { rt, emit: (batch: SessionEvent[]) => handler(batch) };
}
const hooks = () => ({
  reloadSessions: vi.fn(async () => {}),
  patchSession: vi.fn(),
  projectOf: vi.fn(() => 'p1'),
  profileOf: vi.fn(() => 'a1'),
});
const noFrames = (run: () => void) => void run;
const flush = () => new Promise((r) => setTimeout(r, 0));

/** A promise the test resolves by hand (a change on its way). */
function later<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const text = (markup: string) =>
  markup
    .replace(/<!--[^>]*-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const buttons = (markup: string): string[] =>
  [...markup.matchAll(/<(button|a)\b(?:"[^"]*"|[^>"])*>([\s\S]*?)<\/\1>/gu)].map((m) => text(m[2] ?? ''));
/** An action that would buy or turn on usage credits (amendments 3.4). */
const CREDITS_ACTION =
  /\b(buy|purchase|turn on|enable|top up|get more|add|upgrade|manage)\b[^.]*\bcredits?\b/iu;
/** Words that would offer another account or an account action (C5). */
const ACCOUNT_ACTIONS =
  /another account|switch account|move to|continue in|use account|sign in|add an account/iu;

describe('honest chips (ux-audit P1-4, BT-04)', () => {
  it('a running chat shows a pick with a spinner until the CLI answers, and a refusal rolls it back', async () => {
    const answer = later<Result<ApplyOutcome>>();
    const { rt } = runtime({ setModel: vi.fn(() => answer.promise) });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    const s = store.get('s1') as LiveSession;
    expect(s.running).toBe(true);
    const pick = store.setModel('s1', 'haiku');
    expect(chipView(s)).toMatchObject({ model: 'haiku', pending: 'model' });
    // Nothing is stored before the CLI took it.
    expect(s.options.model).toBeNull();
    answer.resolve(refused('controlRequestRefused', 'The CLI refused to change the model.'));
    await pick;
    expect(chipView(s)).toMatchObject({ model: null, pending: null });
    expect(s.actionError?.code).toBe('controlRequestRefused');
  });

  it('a stopped chat takes the pick at once and rolls it back on a refusal', async () => {
    const answer = later<Result<ApplyOutcome>>();
    const { rt } = runtime({ setPermissionMode: vi.fn(() => answer.promise) }, { running: false });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    const s = store.get('s1') as LiveSession;
    const pick = store.setPermissionMode('s1', 'plan');
    expect(chipView(s)).toMatchObject({ mode: 'plan', pending: null });
    answer.resolve(refused('modeRefused', 'no'));
    await pick;
    expect(chipView(s).mode).toBe('default');
  });

  it('keeps the stored options the runtime returns, and the chip says when a pick applies', async () => {
    const stored: ChatOptions = { ...DEFAULT_OPTIONS, model: 'opus' };
    const { rt, emit } = runtime(
      { setModel: vi.fn(async () => applied('nextStart', stored)) },
      { running: false },
    );
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    const s = store.get('s1') as LiveSession;
    s.models = catalog;
    await store.setModel('s1', 'opus');
    expect(s.options).toEqual(stored);
    expect(s.parts.options.nextStart).toEqual({ model: 'opus' });
    const markup = show(ChatComposer, { session: s });
    expect(markup).toMatch(/aria-description="Applies with the next message"[^>]*data-chip="model"/u);
    // The next process starts with it: the note goes.
    emit([ev('processStarted', {}, { kind: { type: 'processStarted' } })]);
    expect(s.parts.options.nextStart).toEqual({});
  });

  it('a running chat shows the mode its CLI reports, not the stored one', async () => {
    const { rt, emit } = runtime({}, { stored: { ...DEFAULT_OPTIONS, permissionMode: 'plan' } });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    const s = store.get('s1') as LiveSession;
    emit([
      ev(
        'vendorSessionStarted',
        { main: true, model: 'claude-opus-5-5', permissionMode: 'acceptEdits', tools: [], mcpServers: [] },
        { kind: { type: 'vendorSessionStarted' } },
      ),
    ]);
    expect(chipView(s)).toMatchObject({ mode: 'acceptEdits', runningModel: 'claude-opus-5-5' });
    // A pick for the next start is not what the CLI runs.
    emit([ev('permissionModeChanged', { permissionMode: 'plan', applied: 'nextStart', requested: true })]);
    expect(chipView(s).mode).toBe('acceptEdits');
    // A mode the CLI changed on its own is shown and kept for the next resume.
    emit([ev('permissionModeChanged', { permissionMode: 'default' })]);
    expect(chipView(s).mode).toBe('default');
    expect(s.options.permissionMode).toBe('default');
  });

  it('after an app restart the chips show the stored options at once (CU-15)', async () => {
    const stored: ChatOptions = { model: 'fable', permissionMode: 'plan', effort: 'high', ultracode: false };
    // The replay has not ended yet: the stored read alone fills the chips.
    const { rt } = runtime({}, { running: false, stored, marker: false });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    await flush();
    expect(rt.sessions.options).toHaveBeenCalledWith('s1');
    const s = store.get('s1') as LiveSession;
    expect(chipView(s)).toMatchObject({ model: 'fable', mode: 'plan', effort: 'high', ultracode: false });
  });
});

describe('Ultracode where the running model does not have it (F8)', () => {
  it('is never shown as on: the chip says what the CLI applies, and why', async () => {
    const { rt, emit } = runtime({
      applySettings: vi.fn(async () =>
        ok({
          applied: 'now' as const,
          effective: { effort: null, ultracode: false, ultracodeAvailable: false },
          options: { ...DEFAULT_OPTIONS, ultracode: true },
        }),
      ),
    });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    const s = store.get('s1') as LiveSession;
    await store.applySettings('s1', { effort: null, ultracode: true });
    expect(chipView(s)).toMatchObject({ ultracode: true, ultracodeOff: true });
    const xhigh = row('opus', { displayName: 'Opus 5.5', supportedEffortLevels: ['low', 'high', 'xhigh'] });
    const chips = (view = chipView(s)) =>
      text(
        show(EffortMenu, {
          model: xhigh,
          effort: view.effort,
          ultracode: view.ultracode,
          effective: s.effective,
          onpick: () => {},
        }),
      );
    expect(chips()).toContain('Default');
    expect(chips()).not.toContain('Ultracode');
    expect(
      show(EffortMenu, {
        model: xhigh,
        effort: null,
        ultracode: true,
        effective: s.effective,
        onpick: () => {},
      }),
    ).toContain(`aria-description="${en['effort.ultracode.off']}"`);
    // Another model: not known until the CLI says it; then it is on.
    emit([ev('modelChanged', { model: 'opus', applied: 'now' })]);
    expect(chipView(s).ultracodeOff).toBe(false);
    emit([ev('settingsReported', { effort: 'high', ultracode: true, ultracodeAvailable: true })]);
    expect(chipView(s)).toMatchObject({ ultracode: true, ultracodeOff: false });
    expect(chips()).toContain('Ultracode');
    // A stopped chat shows the pick only.
    s.running = false;
    emit([ev('settingsReported', { effort: null, ultracode: false, ultracodeAvailable: false })]);
    expect(chipView(s).ultracodeOff).toBe(false);
  });
});

describe('the effort chip says what the CLI applies (chat.md 2.10)', () => {
  it('names the applied level, and the capped pick in its tooltip', () => {
    const levels = row('opus', { displayName: 'Opus 5.5', supportedEffortLevels: ['low', 'medium', 'high'] });
    const markup = show(EffortMenu, {
      model: levels,
      effort: 'high',
      ultracode: false,
      effective: { effort: 'medium', ultracode: false, ultracodeAvailable: false },
      onpick: () => {},
    });
    const at = markup.indexOf('data-chip="effort"');
    const chip = markup.slice(markup.lastIndexOf('<button', at), markup.indexOf('</button>', at));
    expect(chip).toContain('aria-label="Effort: Medium"');
    expect(chip).toContain('aria-description="High, capped"');
    expect(text(chip.slice(chip.indexOf('data-chip="effort"')))).toMatch(/Medium$/u);
    // What the CLI applies is the pick: nothing to say.
    const same = show(EffortMenu, {
      model: levels,
      effort: 'high',
      ultracode: false,
      effective: { effort: 'high', ultracode: false, ultracodeAvailable: false },
      onpick: () => {},
    });
    expect(same).toContain('aria-label="Effort: High"');
    expect(same).not.toContain('capped');
  });
});

describe('the permission chip of New chat (chat.md 2.1)', () => {
  it('reads Ask first where Auto was wanted, with the reason as its tooltip', () => {
    const markup = show(PermissionMenu, {
      mode: 'default',
      model: null,
      autoPolicy: true,
      off: 'policy',
      onpick: () => {},
    });
    const chip = /<button[^>]*data-chip="mode"[^>]*>/u.exec(markup)?.[0] ?? '';
    expect(chip).toContain('aria-label="Permission mode: Ask first"');
    expect(chip).toContain(`aria-description="${en['mode.off.policy']}"`);
    const plain = show(PermissionMenu, { mode: 'default', model: null, onpick: () => {} });
    expect(/<button[^>]*data-chip="mode"[^>]*>/u.exec(plain)?.[0]).not.toContain('aria-description');
  });
});

describe('the sent bubble matches its userPrompt by id', () => {
  it('binds each bubble to the id its send returned, also for the same words twice', async () => {
    let n = 0;
    const { rt, emit } = runtime({
      send: vi.fn(async () => ok({ queued: true, held: false, reason: null, itemId: `u${++n}` })),
    });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    const s = store.get('s1') as LiveSession;
    for (let i = 0; i < 2; i++) {
      store.editDraft('s1', 'yes');
      await store.send('s1');
    }
    const bubbles = () => s.timeline.items.filter((i): i is UserItem => i instanceof UserItem);
    expect(bubbles().map((b) => b.itemId)).toEqual(['u1', 'u2']);
    // The second prompt's event comes first: it confirms the second bubble, not the first.
    const prompt = (id: string) =>
      ev(
        'userPrompt',
        { text: 'yes', attachments: [], queued: false },
        { itemId: id, kind: { type: 'userPrompt' } },
      );
    emit([prompt('u2')]);
    expect(bubbles().map((b) => [b.itemId, b.pending])).toEqual([
      ['u1', true],
      ['u2', false],
    ]);
    emit([prompt('u1')]);
    expect(bubbles().every((b) => !b.pending)).toBe(true);
    expect(bubbles()).toHaveLength(2);
  });

  it('a prompt that comes before the send returns confirms that bubble once', async () => {
    let fire: () => void = () => {};
    const { rt, emit } = runtime({
      send: vi.fn(async () => {
        fire();
        return ok({ queued: false, held: false, reason: null, itemId: 'u9' });
      }),
    });
    fire = () =>
      emit([
        ev(
          'userPrompt',
          { text: 'hello', attachments: [], queued: false },
          { itemId: 'u9', kind: { type: 'userPrompt' } },
        ),
      ]);
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    store.editDraft('s1', 'hello');
    await store.send('s1');
    const users = (store.get('s1') as LiveSession).timeline.items.filter(
      (i): i is UserItem => i instanceof UserItem,
    );
    expect(users.map((u) => [u.itemId, u.pending])).toEqual([['u9', false]]);
  });
});

describe('the Fable confirmation (L18)', () => {
  it('the first Fable pick in a chat asks and sends nothing; the second does not ask', async () => {
    const { rt } = runtime();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    // The catalog's Fable row does not say "credit": the pick still asks.
    expect(store.options.pickModel('s1', 'fable', catalog)).toBe(true);
    expect(store.get('s1')?.parts.options.fableAsk).toEqual({ model: 'fable' });
    expect(rt.sessions.setModel).not.toHaveBeenCalled();
    expect(rt.sessions.send).not.toHaveBeenCalled();
    await store.options.confirmFable('s1');
    expect(rt.sessions.setModel).toHaveBeenCalledWith('s1', 'fable');
    expect(rt.sessions.send).not.toHaveBeenCalled();
    // Away and back: asked once per chat.
    expect(store.options.pickModel('s1', 'opus', catalog)).toBe(false);
    await flush();
    expect(store.options.pickModel('s1', 'claude-fable-5-2', catalog)).toBe(false);
    expect(store.options.fableConfirmed.has('s1')).toBe(true);
  });

  it('"Keep" changes nothing; another chat asks again; a non-Fable pick never asks', async () => {
    const { rt } = runtime();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    expect(store.options.pickModel('s1', 'claude-fable-5-2', catalog)).toBe(true);
    store.options.cancelFable('s1');
    expect(store.get('s1')?.parts.options.fableAsk).toBeNull();
    expect(rt.sessions.setModel).not.toHaveBeenCalled();
    expect(store.options.pickModel('s2', 'fable', catalog)).toBe(true);
    expect(store.options.pickModel('s3', 'haiku', catalog)).toBe(false);
  });

  it('a Fable pick in a home draft asks once, and the chat it starts does not ask again', async () => {
    const { rt } = runtime({
      start: vi.fn(async () => ok({ sessionId: 'n1', setup: null })),
      send: vi.fn(async () => ok({ queued: false, held: false, reason: null, itemId: 'u1' })),
    });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    const home = store.home;
    expect(home.pickModel('fable', catalog)).toBe(true);
    expect(home.options.model).toBeNull();
    home.confirmFable();
    expect(home.options.model).toBe('fable');
    expect(home.pickModel('opus', catalog)).toBe(false);
    expect(home.pickModel('fable', catalog)).toBe(false);
    expect(rt.sessions.send).not.toHaveBeenCalled();
    home.editDraft('Build the parser');
    const id = await home.startDraft('p1', 'a1', 'plan');
    expect(id).toBe('n1');
    expect(rt.sessions.start).toHaveBeenCalledWith(
      'p1',
      'a1',
      expect.objectContaining({ model: 'fable', permissionMode: 'plan' }),
      expect.any(Function),
    );
    expect(store.options.fableConfirmed.has('n1')).toBe(true);
    expect(store.options.pickModel('n1', 'fable', catalog)).toBe(false);
    // The next draft asks again.
    home.setOptions({ model: null });
    expect(home.pickModel('fable', catalog)).toBe(true);
  });

  it('the question says it in plain words, offers no credits action and names no account', () => {
    const asked = [
      en['model.credits.title'],
      en['model.credits.text'],
      en['model.credits.use'],
      en['model.credits'],
    ];
    expect(en['model.credits.title']).toBe('Use {model}?');
    expect(en['model.credits.text']).toBe('It is billed to usage credits.');
    for (const words of asked) {
      expect(words).not.toMatch(CREDITS_ACTION);
      expect(words).not.toMatch(ACCOUNT_ACTIONS);
      expect(words).not.toMatch(/\baccount\b/iu);
    }
    expect(en['model.credits.use']).not.toMatch(/credit/iu);
  });
});

describe('a DOM scan finds no action that buys or turns on usage credits (amendments 3.4)', () => {
  it('in the composers, the banners, the popover and every UI string', () => {
    const s = new LiveSession('s1');
    s.models = catalog;
    s.parts.options.fableAsk = { model: 'fable' };
    s.parts.alerts.banner = 'runtimeFilesChanged';
    s.running = true;
    const markups = [
      show(ChatComposer, { session: s }),
      show(NewChat),
      render(SessionDetails, { props: { chat: listItem('s1', 'p1'), session: s } }).body,
      show(ComposerNotice, { chat: listItem('s1', 'p1'), session: s, onSignIn: () => {} }),
    ];
    expect(markups[3]).toContain('data-warning-banner="runtimeFilesChanged"');
    for (const markup of markups) {
      for (const b of buttons(markup)) expect(b, b).not.toMatch(CREDITS_ACTION);
      expect(markup).not.toMatch(/href=/u);
    }
    // No string of the dictionary offers it (a "never" sentence only informs).
    for (const [key, value] of Object.entries(en))
      if (!/\bnever\b/iu.test(value)) expect(value, key).not.toMatch(CREDITS_ACTION);
  });
});

describe('the BT-05 banner', () => {
  it('shows for runtimeFilesChanged and internalError with Stop while running, and names no account', async () => {
    const { rt, emit } = runtime();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    const s = store.get('s1') as LiveSession;
    emit([ev('warning', { code: 'eventsDropped' }, { kind: { type: 'warning' } })]);
    expect(s.parts.alerts.banner).toBeNull();
    emit([ev('warning', { code: 'runtimeFilesChanged', message: 'x' }, { kind: { type: 'warning' } })]);
    expect(s.parts.alerts.banner).toBe('runtimeFilesChanged');
    const notice = () => show(ComposerNotice, { chat: listItem('s1', 'p1'), session: s, onSignIn: () => {} });
    const markup = notice();
    expect(buttons(markup)).toEqual(['Stop the chat', '']);
    expect(markup).toContain('role="alert"');
    expect(text(markup)).toContain('Monolith’s files for this chat changed');
    expect(text(markup)).not.toMatch(ACCOUNT_ACTIONS);
    expect(text(markup)).not.toMatch(/\baccount\b/iu);
    s.parts.alerts.banner = 'internalError';
    s.running = false;
    const internal = notice();
    // Only its close button: nothing runs to stop.
    expect(buttons(internal)).toEqual(['']);
    expect(text(internal)).toContain('Monolith hit an error in this chat');
    expect(text(internal)).not.toMatch(/\baccount\b/iu);
    s.running = true;
    s.parts.alerts.banner = 'runtimeFilesChanged';
    // The process ends: its files go with it.
    emit([ev('processExited', { exitCode: 0, stopRequested: true }, { kind: { type: 'processExited' } })]);
    expect(s.parts.alerts.banner).toBeNull();
    // An internal error stays for this run (the chat's sends are held).
    emit([ev('warning', { code: 'internalError' }, { kind: { type: 'warning' } })]);
    emit([ev('processExited', { exitCode: 0, stopRequested: true }, { kind: { type: 'processExited' } })]);
    expect(s.parts.alerts.banner).toBe('internalError');
  });

  it('a replayed warning of a process that no longer runs shows nothing', async () => {
    const { rt } = runtime(
      {
        attachEvents: vi.fn(async (_id, _after, onEvents) => {
          onEvents([ev('warning', { code: 'internalError' }, { kind: { type: 'warning' } }), marker(false)]);
          return ok(false);
        }),
      },
      { running: false },
    );
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    expect(store.get('s1')?.parts.alerts.banner).toBeNull();
  });
});

describe('the Session popover and the account chip', () => {
  it('lists the init’s servers with their status, the tools and the chat’s own account', () => {
    const s = new LiveSession('s1');
    s.running = true;
    s.init = {
      model: 'claude-opus-5-5',
      permissionMode: 'default',
      cwd: 'C:\\src\\p1',
      commands: [],
      tools: ['Read', 'Edit', 'Bash'],
      mcpServers: [
        { name: 'issue-tracker', status: 'connected', source: 'project' },
        { name: 'docs-search', status: 'failed', source: null },
      ],
      effort: null,
    };
    const markup = render(SessionDetails, { props: { chat: listItem('s1', 'p1'), session: s } }).body;
    const shown = text(markup);
    expect(markup).toContain('data-server="issue-tracker"');
    expect(markup).toContain('data-server="docs-search"');
    // W3-02a: the statuses read as words, from init until a view read the details.
    expect(shown).toContain('issue-tracker Connected');
    expect(shown).toContain('docs-search Failed');
    expect(shown).toContain('3 tools');
    expect(shown).toContain('Work');
    expect(shown).not.toMatch(ACCOUNT_ACTIONS);
  });
});

describe('Send and Stop (chat.md 2.9)', () => {
  it('stand together while a turn runs: Send queues; without a turn or agents there is no Stop', () => {
    const s = new LiveSession('s1');
    s.running = true;
    s.state = 'working';
    const working = show(ChatComposer, { session: s });
    expect(working).toContain('data-stop');
    expect(working).toContain('data-send');
    expect(working).toContain('aria-label="Add to the queue"');
    expect(working).toContain('placeholder="Add a message to the queue…"');
    s.state = 'idle';
    const idle = show(ChatComposer, { session: s });
    expect(idle).not.toContain('data-stop');
    expect(idle).toContain('aria-label="Send"');
    expect(idle).toContain('placeholder="Reply…"');
    // The chat's agents run on after the turn: Stop stops them.
    s.parts.activity.tasks = new Map([
      ['a1', { taskId: 'a1', kind: 'agent', status: 'running', ambient: false, background: true } as never],
    ]);
    expect(show(ChatComposer, { session: s })).toContain('data-stop');
  });
});

describe("a chat's `/` list (chat.md 2.11)", () => {
  it('offers what its CLI said, without what needs a terminal, with its skills (New chat too)', () => {
    const s = new LiveSession('s1');
    s.init = { commands: [{ name: 'review', description: 'Review', argumentHint: null }] } as never;
    s.parts.extensions.loaded = { terminalCommands: ['login', 'config'], skills: ['release-notes'] } as never;
    expect(chatCommands(s)).toEqual({
      items: [{ name: 'review', description: 'Review', argumentHint: null }],
      hidden: ['login', 'config'],
      skills: ['release-notes'],
    });
    const none = new LiveSession('s2');
    expect(chatCommands(none)).toEqual({ items: [], hidden: [], skills: [] });
  });
});

describe('a pressed Stop (chat.md 2.9)', () => {
  /** The Stop button's opening tag. */
  const stopTag = (markup: string) => /<button[^>]*data-stop[^>]*>/u.exec(markup)?.[0] ?? '';

  it('spins while what it stopped runs, and is a new Stop once that is another', () => {
    const s = new LiveSession('s1');
    s.running = true;
    s.state = 'working';
    s.parts.view.stopAt = { at: Date.now(), what: 'turn' };
    const pressed = stopTag(show(ChatComposer, { session: s }));
    expect(pressed).toContain('aria-busy="true"');
    expect(pressed).toContain('aria-label="Stop"');
    // A Stop of the agents does not hold the turn's: it stops the turn.
    s.parts.view.stopAt = { at: Date.now(), what: 'agents' };
    const fresh = stopTag(show(ChatComposer, { session: s }));
    expect(fresh).not.toContain('aria-busy');
    expect(fresh).toContain('aria-label="Stop"');
  });
});

describe('the composer box (CU-10, CU-12, CU-16, CU-17, CU-22)', () => {
  it('lists up to 200 commands and counts the rest (CU-10)', () => {
    const names = Array.from({ length: 250 }, (_, i) => `cmd-${String(i).padStart(3, '0')}`);
    const all = slashMenu(names, '');
    expect(all.matches).toHaveLength(200);
    expect(all.more).toBe(50);
    expect(slashMenu(names, 'cmd-24').more).toBe(0);
    expect(en['composer.slash.more']).toBe('Type to find more');
  });

  it("draws the drawn box: files, text, Attach, the caller's chips and end (chat.md 2.0)", () => {
    const props = {
      value: 'Map the session runtime',
      files: [],
      placeholder: 'Reply…',
      label: 'Message',
      onInput: () => {},
      onAttach: () => {},
      onRemoveFile: () => {},
      onProblem: () => {},
      onSend: () => {},
    };
    const markup = show(PromptBox, props);
    expect(markup).toContain('data-measure="composer"');
    expect(markup).toMatch(/<textarea[^>]*aria-label="Message"/u);
    expect(markup).toContain('placeholder="Reply…"');
    expect(markup).toMatch(/aria-label="Attach"/u);
    // One line of text in a chat, three in New chat.
    expect(markup).toContain('min-height: 24px');
    expect(show(PromptBox, { ...props, tall: true })).toContain('min-height: 54px');
  });

  it('Esc cancels a title edit and the blur after it saves nothing (CU-12)', () => {
    const edit = new TitleEdit();
    edit.begin('Old title');
    edit.draft = 'A title I decided not to keep';
    edit.cancel();
    expect(edit.commit('Old title')).toBeNull();
    edit.begin('Old title');
    edit.draft = '  New title ';
    expect(edit.commit('Old title')).toBe('New title');
    expect(edit.commit('Old title')).toBeNull();
  });

  it('an Office paste with text keeps the text; Ctrl+Shift+V pastes the picture (CU-17)', () => {
    const office = { files: 1, text: 'A\tB\n1\t2', asImage: false };
    expect(pasteAction(office)).toBe('text');
    expect(pasteAction({ ...office, asImage: true })).toBe('attach');
    // A copied image (its clipboard holds no plain text) attaches; plain text is text.
    expect(pasteAction({ files: 1, text: '', asImage: false })).toBe('attach');
    expect(pasteAction({ files: 0, text: 'hi', asImage: true })).toBe('text');
  });

  it('the New chat draft survives opening a chat and coming back (CU-16)', () => {
    const home = appSessions.home;
    home.editDraft('A long first prompt about the parser');
    home.setOptions({ permissionMode: 'plan' });
    const first = show(NewChat);
    // New chat unmounts while a chat is open; a new one shows the same draft.
    const again = show(NewChat);
    for (const markup of [first, again]) {
      expect(markup).toContain('A long first prompt about the parser');
      expect(text(markup)).toContain('Plan');
    }
    home.editDraft('');
    home.setOptions({ permissionMode: null });
  });
});
