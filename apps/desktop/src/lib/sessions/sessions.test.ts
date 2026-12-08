import { describe, expect, it, vi } from 'vitest';
import {
  attachProblem,
  composerKey,
  modelName,
  modeOf,
  pickSlash,
  slashMatches,
  slashQuery,
  type DraftAttachment,
} from '$lib/chat/composer';
import { trustChips, trustGroups, trustSections } from '$lib/chat/trust';
import { formatCost } from '$lib/chat/format';
import type { UserItem } from '$lib/chat/timeline.svelte';
import { appliedOf, sendResultOf, signInEventOf, trustStatusOf } from '$lib/runtime/ipc';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type {
  ApplyOutcome,
  ChatSendResult,
  InteractionRequest,
  Result,
  SessionEvent,
  TrustStatus,
} from '$lib/runtime/types';
import { DEFAULT_OPTIONS } from '$lib/runtime/types';
import { SessionsStore } from '$lib/stores/sessions.svelte';
import { needsTrust, refusalOf } from './state';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const refused = (code: string, message = code): Result<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message },
});

const key = (init: Partial<KeyboardEvent>) =>
  ({
    key: '',
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    isComposing: false,
    keyCode: 0,
    ...init,
  }) as KeyboardEvent;

describe('composer', () => {
  it('sends and breaks lines by the keymap, and never stops a turn', () => {
    const ctx = { action: null, empty: false, queued: false };
    expect(composerKey(key({ key: 'Enter' }), { ...ctx, action: 'chat.send' })).toBe('send');
    expect(composerKey(key({ key: 'Enter', shiftKey: true }), { ...ctx, action: 'chat.newLine' })).toBe(
      'newline',
    );
    // Ctrl+J is the window's (the next chat that needs the user), Ctrl+. the chat's Stop.
    expect(composerKey(key({ key: 'j', ctrlKey: true }), { ...ctx, action: 'nextNeedsYou' })).toBeNull();
    expect(composerKey(key({ key: '.', ctrlKey: true }), { ...ctx, action: 'chat.stop' })).toBeNull();
    // Esc is no key of the box: an open list closes, nothing else happens.
    expect(composerKey(key({ key: 'Escape' }), ctx)).toBeNull();
    // An open IME composition owns its keys.
    expect(composerKey(key({ key: 'Enter', isComposing: true }), { ...ctx, action: 'chat.send' })).toBeNull();
    expect(composerKey(key({ key: 'Process', keyCode: 229 }), { ...ctx, action: 'chat.send' })).toBeNull();
  });

  it('edits the last queued message with Up, only in an empty box', () => {
    const up = key({ key: 'ArrowUp' });
    expect(composerKey(up, { action: null, empty: true, queued: true })).toBe('editQueued');
    expect(composerKey(up, { action: null, empty: false, queued: true })).toBeNull();
    expect(composerKey(up, { action: null, empty: true, queued: false })).toBeNull();
    expect(
      composerKey(key({ key: 'ArrowUp', shiftKey: true }), { action: null, empty: true, queued: true }),
    ).toBeNull();
  });

  it('finds the command being typed and inserts the pick without sending', () => {
    expect(slashQuery('/rev', 4)).toBe('rev');
    expect(slashQuery('/', 1)).toBe('');
    expect(slashQuery('/review the diff', 12)).toBeNull();
    expect(slashQuery('hello /x', 8)).toBeNull();
    expect(slashMatches(['review', 'compact', 'pr-comments', '/security-review'], 'rev')).toEqual([
      'review',
      'security-review',
    ]);
    expect(slashMatches(['b', 'a', 'a'], '')).toEqual(['a', 'b']);
    expect(pickSlash('/rev', 'review')).toEqual({ text: '/review ', caret: 8 });
    expect(pickSlash('/rev keep this', 'review')).toEqual({ text: '/review keep this', caret: 8 });
  });

  it('takes only images of the allowed types and sizes', () => {
    expect(attachProblem('image/png', 1000, 0)).toBeNull();
    expect(attachProblem('application/pdf', 1000, 0)).toBe('type');
    expect(attachProblem('image/png', 6 * 1024 * 1024, 0)).toBe('size');
    expect(attachProblem('image/png', 1000, 10)).toBe('count');
  });

  it('names models and modes; never offers bypass', () => {
    expect(modelName('claude-opus-4-5-20251101')).toBe('Opus 4.5');
    expect(modelName('sonnet')).toBe('Sonnet');
    expect(modelName(null)).toBeNull();
    expect(modelName('custom-model')).toBe('custom-model');
    expect(modeOf('acceptEdits')).toBe('acceptEdits');
    expect(modeOf('bypassPermissions')).toBe('default');
    expect(modeOf(null)).toBe('default');
  });

  it('formats the cost estimate', () => {
    expect(formatCost(0.004)).toBe('<$0.01');
    expect(formatCost(0.31)).toBe('$0.31');
    expect(formatCost(null)).toBe('');
  });
});

describe('refusals', () => {
  it('words each refusal from its code and keeps the exact reason', () => {
    const r = (code: string) => refusalOf({ kind: 'refused', code, message: `detail ${code}` });
    expect(r('noInstallation')).toMatchObject({ kind: 'cliMissing', action: 'install' });
    expect(r('belowGate')).toMatchObject({ kind: 'belowGate', action: 'update' });
    expect(r('identityMismatch')).toMatchObject({
      kind: 'identity',
      detail: 'detail identityMismatch',
      action: null,
    });
    expect(r('chatIdentityChanged')).toMatchObject({ kind: 'chatIdentity', action: null });
    expect(r('profileCap')).toMatchObject({ kind: 'cap', action: 'stopIdle' });
    expect(r('profileRemoved')).toMatchObject({ kind: 'removed', action: 'newChat' });
    expect(r('backgroundWork')).toMatchObject({ kind: 'backgroundWork', action: 'stop' });
    expect(r('bridgeUnavailable')).toMatchObject({ kind: 'bridge', action: 'retry' });
    expect(r('notSignedIn')).toMatchObject({ kind: 'notSignedIn', action: 'signIn' });
    expect(r('apiKeySource')).toMatchObject({ kind: 'apiKey', action: null });
    expect(r('whatever')).toMatchObject({ kind: 'other', action: 'retry', text: 'refusal.other' });
    expect(needsTrust({ kind: 'refused', code: 'trustRequired', message: '' })).toBe(true);
    expect(needsTrust(null)).toBe(false);
  });
});

describe('IPC shapes, read tolerantly', () => {
  it('reads send results, apply results and trust status', () => {
    expect(sendResultOf({ outcome: 'queued', reason: null, itemId: 'u1' })).toEqual({
      queued: true,
      held: false,
      reason: null,
      itemId: 'u1',
    });
    expect(sendResultOf({ outcome: 'held', reason: 'internalError', itemId: 'x' })).toEqual({
      queued: false,
      held: true,
      reason: 'internalError',
      itemId: null,
    });
    // A runtime without item ids: the bubble is matched by text.
    expect(sendResultOf({ outcome: 'sent', reason: null }).itemId).toBeNull();
    expect(appliedOf({ applied: 'now' })).toBe('now');
    expect(appliedOf({ applied: 'whatever' })).toBe('nextStart');
    const status = trustStatusOf({
      trusted: false,
      fingerprint: 'fp',
      acceptedAt: 1,
      blocking: true,
      folder: 'C:\\src\\x',
      items: [
        {
          kind: 'helper',
          name: 'apiKeyHelper',
          detail: 'node k.js',
          source: '.claude\\settings.json',
          warning: 'credentials',
          blocking: true,
          applies: 'now',
          flags: [],
        },
        {
          kind: 'strange',
          name: 'x',
          detail: null,
          source: '',
          warning: null,
          blocking: false,
          applies: 'later?',
          flags: ['parent'],
        },
        {
          kind: 'injected',
          name: 'deploy',
          detail: 'git status',
          source: '..\\.claude\\skills\\deploy\\SKILL.md',
          warning: null,
          blocking: false,
          applies: 'now',
          flags: ['parent'],
        },
        {
          kind: 'hook',
          name: 'PostToolUse',
          detail: 'command: lint.cmd',
          source: '.claude\\agents\\r.md',
          warning: null,
          blocking: false,
          applies: 'cliTrust',
          flags: [],
        },
      ],
    });
    expect(status).toMatchObject({
      trusted: false,
      fingerprint: 'fp',
      changed: true,
      blocking: true,
    });
    expect(status.items.slice(0, 2)).toEqual([
      {
        kind: 'helper',
        name: 'apiKeyHelper',
        detail: 'node k.js',
        source: '.claude\\settings.json',
        warning: 'credentials',
        blocking: true,
        applies: 'now',
        flags: [],
      },
      // An unknown kind is "other"; an unknown timing counts as running now.
      {
        kind: 'other',
        name: 'x',
        detail: null,
        source: null,
        warning: null,
        blocking: false,
        applies: 'now',
        flags: ['parent'],
      },
    ]);
    expect(trustGroups(status.items).map((g) => g.kind)).toEqual(['helper', 'hook', 'injected', 'other']);
    // Two sections: what runs in chats now first, then what needs Claude Code's own trust.
    expect(trustSections(status.items).map((s) => [s.applies, s.groups.map((g) => g.kind)])).toEqual([
      ['now', ['helper', 'injected', 'other']],
      ['cliTrust', ['hook']],
    ]);
    expect(trustSections([])).toEqual([]);
    expect(trustChips({ ...status.items[2], flags: ['nested', 'symlink', 'unknown', 'injected'] })).toEqual([
      'injected',
      'symlink',
      'nested',
    ]);
    // Never trusted before: not "changed".
    expect(
      trustStatusOf({
        trusted: false,
        fingerprint: 'f',
        acceptedAt: null,
        blocking: false,
        folder: '',
        items: [],
      }),
    ).toMatchObject({ changed: false, folder: null });
  });

  it("reads a login's events as the browser sign-in reports them", () => {
    expect(signInEventOf({ type: 'started', mode: 'browser' })).toBeNull();
    expect(signInEventOf({ type: 'exited', exitCode: 1 })).toEqual({ type: 'exited', exitCode: 1 });
  });
});

// ---------------------------------------------------------------------------------------
// The store

let seq = 0;
function event(
  kind: string,
  payload: SessionEvent['payload'] = {},
  extra: Partial<SessionEvent> = {},
): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: seq,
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

const card: InteractionRequest = {
  id: 'r1',
  sessionId: 's1',
  itemId: null,
  kind: { type: 'permission' },
  title: 'Bash',
  payload: {},
  options: [
    { id: 'allow-once', label: 'Allow once', kind: 'allowOnce', scope: null, detail: null, scopes: [] },
  ],
  form: null,
  expiresAt: null,
};

const attachment: DraftAttachment = {
  id: 'a1',
  name: 'shot.png',
  mediaType: 'image/png',
  size: 3,
  dataBase64: 'AAA',
  url: 'data:image/png;base64,AAA',
};

const trust = (trusted: boolean): TrustStatus => ({
  trusted,
  fingerprint: 'fp-1',
  items: [],
  changed: false,
  blocking: false,
  folder: 'C:\\src\\p1',
});

function runtime(over: Partial<Runtime['sessions']> = {}, trustOver: Partial<Runtime['trust']> = {}) {
  let handler: EventsHandler = () => {};
  const send = vi.fn(async (): Promise<Result<ChatSendResult>> =>
    ok({ queued: false, held: false, reason: null, itemId: null }),
  );
  const answer = vi.fn(async () => ok(null));
  const rt: Runtime = {
    ...notConnected,
    available: true,
    sessions: {
      ...notConnected.sessions,
      start: vi.fn(async (_p, _a, _o, onEvents) => {
        handler = onEvents;
        return ok({ sessionId: 's1', setup: null });
      }),
      send,
      interrupt: vi.fn(async () => ok(null)),
      stop: vi.fn(async () => ok({ exited: true })),
      setModel: vi.fn(async (): Promise<Result<ApplyOutcome>> => ok({ applied: 'now', options: null })),
      setPermissionMode: vi.fn(async (): Promise<Result<ApplyOutcome>> =>
        ok({ applied: 'now', options: null }),
      ),
      rename: vi.fn(async () => ok(null)),
      attachEvents: vi.fn(async (_id, _after, onEvents) => {
        handler = onEvents;
        return ok(true);
      }),
      ...over,
    },
    trust: {
      ...notConnected.trust,
      status: vi.fn(async () => ok(trust(false))),
      accept: vi.fn(async () => ok(trust(true))),
      ...trustOver,
    },
    interactions: { open: vi.fn(async () => ok([])), answer },
  };
  return { rt, emit: (batch: SessionEvent[]) => handler(batch), send, answer };
}

const hooks = () => ({
  reloadSessions: vi.fn(async () => {}),
  patchSession: vi.fn(),
  projectOf: vi.fn(() => 'p1'),
});
const noFrames = (run: () => void) => void run;
const request = (text = 'fix the build', extra = {}) => ({
  projectId: 'p1',
  profileId: 'a1',
  options: DEFAULT_OPTIONS,
  text,
  attachments: [],
  ...extra,
});
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('SessionsStore', () => {
  it('starts a chat and sends the typed text as its first message, both from the one Send', async () => {
    const { rt, send } = runtime();
    const h = hooks();
    const onStarted = vi.fn();
    const store = new SessionsStore(() => rt, h, noFrames);
    const id = await store.start(request('fix the build', { attachments: [attachment], onStarted }));
    expect(id).toBe('s1');
    expect(rt.sessions.start).toHaveBeenCalledWith('p1', 'a1', DEFAULT_OPTIONS, expect.any(Function));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('s1', {
      text: 'fix the build',
      attachments: [{ name: 'shot.png', mediaType: 'image/png', dataBase64: 'AAA' }],
    });
    const live = store.get('s1');
    expect(live?.state).toBe('starting');
    expect(live?.timeline.items[0]).toMatchObject({ kind: 'user', text: 'fix the build' });
    // A new chat has nothing stored to read and no card: a refused first message leaves no "Loading…".
    expect([live?.loaded, live?.cardsKnown]).toEqual([true, true]);
    expect(onStarted).toHaveBeenCalledWith('s1');
    // The list is read again once the message went.
    await settle();
    expect(h.reloadSessions).toHaveBeenCalled();
    // An empty text starts nothing.
    expect(await store.start(request('   '))).toBeNull();
    expect(rt.sessions.start).toHaveBeenCalledTimes(1);
  });

  it('shows the new chat as soon as it exists, its message in it, while the CLI starts', async () => {
    let answer: (result: Result<ChatSendResult>) => void = () => {};
    const send = vi.fn(() => new Promise<Result<ChatSendResult>>((done) => (answer = done)));
    const { rt } = runtime({ send });
    const h = { ...hooks(), listed: vi.fn(), started: vi.fn() };
    const onStarted = vi.fn();
    const store = new SessionsStore(() => rt, h, noFrames);
    const asked = request('fix the build\nand the tests', { onStarted });
    expect(await store.start(asked)).toBe('s1');
    // The chat's row stands in the list and its view comes, the message in it, its send on its way.
    expect(h.listed).toHaveBeenCalledWith('s1', asked);
    expect(onStarted).toHaveBeenCalledWith('s1');
    expect(send).toHaveBeenCalledTimes(1);
    expect(store.get('s1')?.timeline.items[0]).toMatchObject({
      kind: 'user',
      text: 'fix the build\nand the tests',
    });
    expect(store.starting).toBe(false);
    await settle();
    expect([h.reloadSessions, h.started].map((f) => f.mock.calls.length)).toEqual([0, 0]);
    answer(ok({ queued: false, held: false, reason: null, itemId: 'u1' }));
    await settle();
    expect([h.reloadSessions, h.started].map((f) => f.mock.calls.length)).toEqual([1, 1]);
  });

  it('keeps a refused first message in its chat: the notice there, the text back in its draft', async () => {
    const { rt } = runtime({ send: vi.fn(async () => refused('notSignedIn', 'no sign-in')) });
    const onStarted = vi.fn();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    expect(await store.start(request('fix the build', { onStarted }))).toBe('s1');
    await settle();
    const live = store.get('s1');
    expect(onStarted).toHaveBeenCalledWith('s1');
    expect([live?.refusal?.code, live?.draft, live?.timeline.items.length]).toEqual([
      'notSignedIn',
      'fix the build',
      0,
    ]);
    // New chat's own line says nothing: the chat it started says it.
    expect(store.startError).toBeNull();
  });

  it('puts a refused first message back before what was typed in its chat while it went', async () => {
    let answer: (result: Result<ChatSendResult>) => void = () => {};
    const send = vi.fn(() => new Promise<Result<ChatSendResult>>((done) => (answer = done)));
    const { rt } = runtime({ send });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    expect(await store.start(request('fix the build', { attachments: [attachment] }))).toBe('s1');
    // The chat shows while its first message goes; the user types on.
    store.editDraft('s1', 'and the tests');
    answer(refused('notSignedIn', 'no sign-in'));
    await settle();
    const live = store.get('s1');
    expect([live?.refusal?.code, live?.draft, live?.attachments, live?.timeline.items.length]).toEqual([
      'notSignedIn',
      'fix the build\n\nand the tests',
      [attachment],
      0,
    ]);
  });

  it('sends exactly a first message refused for trust again on "Trust"; what was typed meanwhile stays', async () => {
    let answer: (result: Result<ChatSendResult>) => void = () => {};
    const { rt, send } = runtime();
    send.mockImplementationOnce(() => new Promise<Result<ChatSendResult>>((done) => (answer = done)));
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    expect(await store.start(request('fix the build', { attachments: [attachment] }))).toBe('s1');
    store.editDraft('s1', 'and the tests');
    answer(refused('trustRequired'));
    await settle();
    const live = store.get('s1');
    expect(store.trust).toMatchObject({ projectId: 'p1', sessionId: 's1', then: 'send' });
    // Behind the gate the message is back in the composer, before what was typed.
    expect([live?.draft, live?.attachments]).toEqual(['fix the build\n\nand the tests', [attachment]]);
    expect(await store.acceptTrust()).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith('s1', {
      text: 'fix the build',
      attachments: [{ name: 'shot.png', mediaType: 'image/png', dataBase64: 'AAA' }],
    });
    expect([live?.draft, live?.attachments]).toEqual(['and the tests', []]);
    expect(live?.timeline.items.map((i) => (i.kind === 'user' ? i.text : i.kind))).toEqual(['fix the build']);
  });

  it('keeps a first message refused for trust before what was typed when the gate is cancelled', async () => {
    let answer: (result: Result<ChatSendResult>) => void = () => {};
    const { rt, send } = runtime();
    send.mockImplementationOnce(() => new Promise<Result<ChatSendResult>>((done) => (answer = done)));
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.start(request('fix the build'));
    store.editDraft('s1', 'fix the build');
    answer(refused('trustRequired'));
    await settle();
    store.cancelTrust();
    expect(store.get('s1')?.draft).toBe('fix the build\n\nfix the build');
    expect(send).toHaveBeenCalledTimes(1);
    // Sent from there, it is the whole draft, as any.
    expect(await store.send('s1')).toBe(true);
    expect(send).toHaveBeenLastCalledWith('s1', { text: 'fix the build\n\nfix the build', attachments: [] });
    expect(store.get('s1')?.draft).toBe('');
  });

  it('keeps a refused start as the reason, with no chat', async () => {
    const { rt, send } = runtime({ start: vi.fn(async () => refused('notSignedIn', 'no sign-in')) });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    expect(await store.start(request())).toBeNull();
    expect(store.startError?.code).toBe('notSignedIn');
    expect(store.live.size).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('asks for trust; only "Trust" records it, and then the start continues', async () => {
    const start = vi
      .fn<Runtime['sessions']['start']>()
      .mockResolvedValueOnce(refused('trustRequired'))
      .mockResolvedValueOnce(ok({ sessionId: 's1', setup: null }));
    const { rt, send } = runtime({ start });
    const onStarted = vi.fn();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    expect(await store.start(request('go', { onStarted }))).toBeNull();
    expect(store.startError).toBeNull();
    await settle();
    expect(store.trust).toMatchObject({ projectId: 'p1', then: 'start', status: { fingerprint: 'fp-1' } });
    expect(rt.trust.accept).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(await store.acceptTrust()).toBe(true);
    expect(rt.trust.accept).toHaveBeenCalledWith('p1', 'fp-1');
    expect(store.trust).toBeNull();
    expect(start).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(1);
    expect(onStarted).toHaveBeenCalledWith('s1');
  });

  it('a send refused for trust asks with the chat, so its session mods are listed', async () => {
    const { rt, send } = runtime();
    send.mockResolvedValueOnce(refused('trustRequired'));
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    store.editDraft('s1', 'continue');
    expect(await store.send('s1')).toBe(false);
    await settle();
    expect(store.trust).toMatchObject({ projectId: 'p1', sessionId: 's1', then: 'send' });
    expect(rt.trust.status).toHaveBeenCalledWith('p1', 's1');
    expect(await store.acceptTrust()).toBe(true);
    expect(rt.trust.accept).toHaveBeenCalledWith('p1', 'fp-1', 's1');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('cancelling the trust dialog starts nothing', async () => {
    const { rt } = runtime({ start: vi.fn(async () => refused('trustRequired')) });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.start(request());
    await settle();
    store.cancelTrust();
    expect(store.trust).toBeNull();
    expect(await store.acceptTrust()).toBe(false);
    expect(rt.trust.accept).not.toHaveBeenCalled();
    expect(rt.sessions.start).toHaveBeenCalledTimes(1);
  });

  it('stops trusting only where it was opened to review, and says what could not be', async () => {
    const revoke = vi.fn<Runtime['trust']['revoke']>(async () => ok(null));
    const { rt } = runtime({}, { status: vi.fn(async () => ok(trust(true))), revoke });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    const after = vi.fn(async () => {});
    store.askTrust('p1', 'worktree', after);
    await settle();
    expect(await store.revokeTrust()).toBe(false);
    store.askTrust('p1', 'settings', after);
    await settle();
    revoke.mockResolvedValueOnce(refused('storage'));
    expect(await store.revokeTrust()).toBe(false);
    expect(store.trust).toMatchObject({ busy: false, error: { code: 'storage' } });
    expect(after).not.toHaveBeenCalled();
    expect(await store.revokeTrust()).toBe(true);
    expect(revoke).toHaveBeenLastCalledWith('p1');
    expect([store.trust, after.mock.calls.length]).toEqual([null, 1]);
    expect(rt.trust.accept).not.toHaveBeenCalled();
  });

  it('tells its listeners each trust given or taken back, and nothing that was not', async () => {
    const revoke = vi.fn<Runtime['trust']['revoke']>(async () => ok(null));
    const { rt } = runtime({}, { status: vi.fn(async () => ok(trust(true))), revoke });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    const heard = vi.fn();
    const stop = store.onTrust(heard);
    store.askTrust('p1', 'lsp', async () => undefined);
    await settle();
    store.cancelTrust();
    expect(heard).not.toHaveBeenCalled();
    store.askTrust('p1', 'lsp', async () => undefined);
    await settle();
    expect(await store.acceptTrust()).toBe(true);
    expect(heard.mock.calls).toEqual([['p1', true]]);
    store.askTrust('p1', 'settings', async () => undefined);
    await settle();
    revoke.mockResolvedValueOnce(refused('storage'));
    expect(await store.revokeTrust()).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(await store.revokeTrust()).toBe(true);
    expect(heard.mock.calls).toEqual([
      ['p1', true],
      ['p1', false],
    ]);
    stop();
    store.askTrust('p1', 'lsp', async () => undefined);
    await settle();
    await store.acceptTrust();
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('sends the draft on the call; a refused send puts the text back', async () => {
    const { rt, send } = runtime();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    store.editDraft('s1', 'hello');
    const pdf: DraftAttachment = {
      id: 'a2',
      name: 'spec.pdf',
      mediaType: 'application/pdf',
      size: 4,
      dataBase64: 'JVBE',
      url: 'data:application/pdf;base64,JVBE',
    };
    store.addAttachments('s1', [attachment, pdf]);
    expect(await store.send('s1')).toBe(true);
    const live = store.get('s1');
    expect(live?.draft).toBe('');
    expect(live?.attachments).toEqual([]);
    expect(live?.timeline.items.at(-1)).toMatchObject({ kind: 'user', text: 'hello', pending: true });
    // Its bubble shows the image's preview and the PDF's name.
    const bubble = live?.timeline.items.at(-1) as UserItem;
    expect(bubble.attachments.map((a) => [a.kind, a.url])).toEqual([
      ['image', attachment.url],
      ['file', null],
    ]);
    // An empty draft sends nothing.
    expect(await store.send('s1')).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);

    send.mockResolvedValueOnce(refused('bridgeUnavailable', 'bridge down'));
    store.editDraft('s1', 'again');
    store.addAttachments('s1', [attachment]);
    expect(await store.send('s1')).toBe(false);
    expect(live?.draft).toBe('again');
    expect(live?.attachments).toEqual([attachment]);
    expect(live?.refusal?.code).toBe('bridgeUnavailable');
    expect(live?.timeline.items.filter((i) => i.kind === 'user')).toHaveLength(1);
  });

  it('puts nothing before what was typed meanwhile when a send of files alone is refused', async () => {
    let answer: (result: Result<ChatSendResult>) => void = () => {};
    const { rt, send } = runtime();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    const live = store.get('s1');
    for (const code of ['profileBusy', 'trustRequired']) {
      send.mockImplementationOnce(() => new Promise<Result<ChatSendResult>>((done) => (answer = done)));
      store.editDraft('s1', '');
      store.addAttachments('s1', [attachment]);
      const sent = store.send('s1');
      // The files went; the user types on.
      store.editDraft('s1', 'and this one');
      answer(refused(code));
      expect(await sent).toBe(false);
      expect([live?.draft, live?.attachments], code).toEqual(['and this one', [attachment]]);
      store.removeAttachment('s1', attachment.id);
    }
    // Cancel in the trust gate leaves it so.
    store.cancelTrust();
    expect(live?.draft).toBe('and this one');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('sends exactly the files of a send refused for trust again on "Trust"; what was typed stays', async () => {
    let answer: (result: Result<ChatSendResult>) => void = () => {};
    const { rt, send } = runtime();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    send.mockImplementationOnce(() => new Promise<Result<ChatSendResult>>((done) => (answer = done)));
    store.addAttachments('s1', [attachment]);
    const sent = store.send('s1');
    store.editDraft('s1', 'and this one');
    answer(refused('trustRequired'));
    expect(await sent).toBe(false);
    await settle();
    expect(await store.acceptTrust()).toBe(true);
    expect(send).toHaveBeenLastCalledWith('s1', {
      text: '',
      attachments: [{ name: 'shot.png', mediaType: 'image/png', dataBase64: 'AAA' }],
    });
    const live = store.get('s1');
    expect([live?.draft, live?.attachments]).toEqual(['and this one', []]);
  });

  it('marks a chat as running again when a send resumed it', async () => {
    const { rt, send } = runtime({ attachEvents: vi.fn(async () => ok(false)) });
    send.mockResolvedValueOnce(ok({ queued: false, held: false, reason: null, itemId: null }));
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    expect(store.get('s1')?.running).toBe(false);
    store.editDraft('s1', 'continue');
    await store.send('s1');
    expect(store.get('s1')?.running).toBe(true);
  });

  it('attaches one events channel per chat, so streamed text arrives once', async () => {
    const { rt } = runtime();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    await store.open('s1');
    expect(rt.sessions.attachEvents).toHaveBeenCalledTimes(1);
  });

  it('applies events once (dedupe by seq) and keeps the init facts', async () => {
    const { rt, emit } = runtime();
    const h = hooks();
    const store = new SessionsStore(() => rt, h, noFrames);
    await store.open('s1');
    const init = event('vendorSessionStarted', { model: 'opus', slashCommands: ['compact'], cwd: 'C:\\x' });
    const prompt = event('userPrompt', { text: 'hi' });
    emit([init, prompt, event('statusChanged', { state: 'working' })]);
    emit([prompt]);
    const live = store.get('s1');
    expect(live?.init).toMatchObject({
      model: 'opus',
      commands: [{ name: 'compact', description: null, argumentHint: null }],
      cwd: 'C:\\x',
    });
    expect(live?.state).toBe('working');
    expect(live?.working).toBe(true);
    expect(live?.timeline.items.filter((i) => i.kind === 'user')).toHaveLength(1);
    expect(h.patchSession).toHaveBeenCalledWith('s1', {
      status: { state: 'working' },
      ts: expect.any(Number),
    });
    emit([event('chatRenamed', { title: ' Fix CI ' })]);
    expect(live?.title).toBe('Fix CI');
  });

  it('answers a card only on the call; it turns read-only and closes on timeout or exit', async () => {
    const { rt, emit, answer } = runtime();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    emit([
      event('interactionOpened', { request: card as never }),
      event('interactionOpened', { request: { ...card, id: 'r2' } as never }),
      event('interactionOpened', { request: { ...card, id: 'r3' } as never }),
    ]);
    expect(store.inbox.map((c) => c.request.id)).toEqual(['r1', 'r2', 'r3']);
    expect(store.get('s1')?.timeline.items.map((i) => i.key)).toEqual(['card:r1', 'card:r2', 'card:r3']);
    expect(answer).not.toHaveBeenCalled();
    expect(
      await store.answer('r1', {
        optionId: 'allow-once',
        formValues: null,
        message: null,
        destination: null,
        interrupt: false,
      }),
    ).toBe(true);
    expect(store.card('r1')).toMatchObject({ status: 'answered', answeredWith: 'allow-once' });
    expect(
      await store.answer('r1', {
        optionId: 'allow-once',
        formValues: null,
        message: null,
        destination: null,
        interrupt: false,
      }),
    ).toBe(false);
    emit([
      event('interactionClosed', { requestId: 'r2', reason: 'expired' }),
      event('processExited', { exitCode: 0, stopRequested: true }),
    ]);
    expect(store.card('r2')?.status).toBe('expired');
    expect(store.card('r3')?.status).toBe('sessionEnded');
    expect(store.get('s1')?.running).toBe(false);
    expect(store.get('s1')?.state).toBe('exited');
  });

  it('reports a crash with its excerpt; Retry sends the last message again, only on the call', async () => {
    const { rt, emit, send } = runtime();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    emit([
      event('userPrompt', { text: 'build it' }, { itemId: 'u1' }),
      event('processExited', { exitCode: 1, stopRequested: false, error: 'panic: settings' }),
      event('statusChanged', { state: 'error', reason: 'processExited' }),
    ]);
    expect(store.get('s1')?.state).toBe('error');
    expect(store.get('s1')?.stateReason).toBe('panic: settings');
    expect(send).not.toHaveBeenCalled();
    expect(await store.retry('s1')).toBe(true);
    expect(send).toHaveBeenCalledWith('s1', { text: 'build it', attachments: [] });
  });

  it('puts a last message with images back into the composer instead of sending it', async () => {
    const { rt, emit, send } = runtime();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    emit([
      event('userPrompt', {
        text: 'look',
        attachments: [{ kind: 'image', name: 'a.png', mediaType: 'image/png' }],
      }),
    ]);
    expect(await store.retry('s1')).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(store.get('s1')?.draft).toBe('look');
  });

  it('sends a message it sent with its files again on Try again, files and all', async () => {
    const { rt, emit, send } = runtime();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    const live = store.get('s1');
    if (!live) throw new Error('not open');
    store.editDraft('s1', 'look');
    live.attachments = [attachment];
    expect(await store.send('s1')).toBe(true);
    emit([
      event(
        'userPrompt',
        { text: 'look', attachments: [{ kind: 'image', name: 'shot.png', mediaType: 'image/png' }] },
        { itemId: 'u1' },
      ),
      event('processExited', { exitCode: 1, stopRequested: false, error: 'panic' }),
    ]);
    send.mockClear();
    expect(await store.retry('s1')).toBe(true);
    expect(send).toHaveBeenCalledWith('s1', {
      text: 'look',
      attachments: [{ name: 'shot.png', mediaType: 'image/png', dataBase64: 'AAA' }],
    });
    // The box keeps what the user typed since.
    expect(live.draft).toBe('');
  });

  it('keeps the commands, model and mode the CLI reports, and idle exits are not errors', async () => {
    const { rt, emit } = runtime();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    emit([
      event('vendorSessionStarted', { model: 'opus', slashCommands: ['compact'], effort: 'high' }),
      event('commandsChanged', { commands: [{ name: 'review', description: 'Review a PR' }] }),
      event('modelChanged', { model: 'sonnet', applied: 'now' }),
      event('permissionModeChanged', { permissionMode: 'acceptEdits' }),
      event('apiRetry', { attempt: 2, maxRetries: 10 }),
    ]);
    const live = store.get('s1');
    expect(live?.init?.commands).toEqual([
      { name: 'review', description: 'Review a PR', argumentHint: null },
    ]);
    expect(live?.init?.model).toBe('sonnet');
    expect(live?.init?.effort).toBe('high');
    expect(live?.options.permissionMode).toBe('acceptEdits');
    expect(live?.retrying).toEqual({ attempt: 2, maxRetries: 10 });
    emit([event('processExited', { exitCode: 0, idleExit: true })]);
    expect(live?.state).toBe('exited');
    expect(live?.stateReason).toBe('idle');
  });

  it('puts a held send back into the draft with the reason', async () => {
    const { rt, send } = runtime();
    send.mockResolvedValueOnce(ok({ queued: false, held: true, reason: 'internalError', itemId: null }));
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    store.editDraft('s1', 'hi');
    expect(await store.send('s1')).toBe(false);
    expect(store.get('s1')?.draft).toBe('hi');
    expect(store.get('s1')?.refusal?.code).toBe('internalError');
  });

  it('interrupts only while working; model and mode go to the runtime', async () => {
    const { rt, emit } = runtime();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    expect(await store.interrupt('s1')).toBe(false);
    emit([event('statusChanged', { state: 'working' })]);
    expect(await store.interrupt('s1')).toBe(true);
    expect(rt.sessions.interrupt).toHaveBeenCalledTimes(1);
    await store.setModel('s1', 'sonnet');
    expect(rt.sessions.setModel).toHaveBeenCalledWith('s1', 'sonnet');
    await store.setPermissionMode('s1', 'plan');
    expect(rt.sessions.setPermissionMode).toHaveBeenCalledWith('s1', 'plan');
    expect(store.get('s1')?.options).toMatchObject({ model: 'sonnet', permissionMode: 'plan' });
  });

  it('keeps a failed control as an error to show', async () => {
    const { rt } = runtime({ setModel: vi.fn(async () => refused('notSupported', 'later')) });
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    await store.setModel('s1', 'haiku');
    expect(store.get('s1')?.actionError?.message).toBe('later');
    // A refused change is not kept: the chip shows what the chat really uses.
    expect(store.get('s1')?.options.model).toBeNull();
  });

  it('renames through chat_rename and patches the sidebar', async () => {
    const { rt } = runtime();
    const h = hooks();
    const store = new SessionsStore(() => rt, h, noFrames);
    expect(await store.rename('s1', '  New title ')).toBe(true);
    expect(rt.sessions.rename).toHaveBeenCalledWith('s1', 'New title');
    expect(h.patchSession).toHaveBeenCalledWith('s1', { title: 'New title' });
    expect(await store.rename('s1', '  ')).toBe(false);
  });

  it('does nothing without a runtime', async () => {
    const store = new SessionsStore(() => notConnected, hooks(), noFrames);
    await store.open('s1');
    expect(store.available).toBe(false);
    expect(store.get('s1')?.attached).toBe(false);
  });
});

describe('live facts found with the runtime', () => {
  it('titles an untitled chat with the first line of its first prompt', async () => {
    const { rt, emit } = runtime();
    const h = { ...hooks(), titleOf: vi.fn(() => '') };
    const store = new SessionsStore(() => rt, h, noFrames);
    await store.open('s1');
    emit([event('userPrompt', { text: '\n  Fix the build\nand the docs' })]);
    expect(store.get('s1')?.title).toBe('Fix the build');
    expect(h.patchSession).toHaveBeenCalledWith('s1', { title: 'Fix the build' });
    emit([event('userPrompt', { text: 'Second prompt' })]);
    expect(store.get('s1')?.title).toBe('Fix the build');
    // The title the CLI made of that prompt replaces the first line, in the list too.
    emit([event('chatRenamed', { title: 'Build and docs fixes', source: 'generated', cli: true })]);
    expect(store.get('s1')?.title).toBe('Build and docs fixes');
    expect(h.patchSession).toHaveBeenLastCalledWith('s1', { title: 'Build and docs fixes' });
  });

  it('leaves a stored title alone', async () => {
    const { rt, emit } = runtime();
    const store = new SessionsStore(() => rt, { ...hooks(), titleOf: () => 'Named' }, noFrames);
    await store.open('s1');
    emit([event('userPrompt', { text: 'hello' })]);
    expect(store.get('s1')?.title).toBeNull();
  });

  it('marks a message the runtime could not write', async () => {
    const { rt, emit } = runtime();
    const store = new SessionsStore(() => rt, hooks(), noFrames);
    await store.open('s1');
    emit([
      event('userPrompt', { text: 'hi' }, { itemId: 'u9' }),
      event('warning', { code: 'inputNotSent', itemId: 'u9' }),
    ]);
    expect(store.get('s1')?.timeline.items[0]).toMatchObject({ kind: 'user', notSent: true });
  });
});
