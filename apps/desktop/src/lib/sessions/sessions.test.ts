import { describe, expect, it, vi } from 'vitest';
import { HAND_BACK } from '$lib/cards/model';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import { BufferedTerminal } from '$lib/runtime/terminal';
import type { InteractionRequest, Result, SendResult, SessionEvent } from '$lib/runtime/types';
import { SessionsStore } from '$lib/stores/sessions.svelte';
import {
  canInterrupt,
  composerKey,
  composerOutcome,
  gateLooksOpen,
  holdReason,
  sendWarnings,
} from './composer';
import { refusalOf, sessionPill } from './state';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });

describe('composer outcomes (brief 4.2)', () => {
  it('clears the draft when sent', () => {
    const o = composerOutcome({ outcome: 'sent', written: true, reason: null, warnings: [] });
    expect(o).toMatchObject({ kind: 'sent', clearDraft: true, showTerminal: false, offerSendNow: false });
  });

  it('tells queued-by-Claude from kept-as-draft', () => {
    expect(composerOutcome({ outcome: 'queued', written: true, reason: null, warnings: [] })).toMatchObject({
      kind: 'queuedByCli',
      clearDraft: true,
      offerSendNow: false,
    });
    expect(composerOutcome({ outcome: 'queued', written: false, reason: null, warnings: [] })).toMatchObject({
      kind: 'kept',
      clearDraft: false,
      offerSendNow: true,
    });
  });

  it('keeps a held draft and shows the terminal with the reason', () => {
    expect(
      composerOutcome({ outcome: 'held', written: false, reason: 'dialog', warnings: [] }),
    ).toMatchObject({
      kind: 'held',
      clearDraft: false,
      showTerminal: true,
      reason: 'composer.hold.dialog',
    });
    // Text already in the TUI prompt: the draft goes (no duplicate), finish in the terminal.
    expect(
      composerOutcome({ outcome: 'held', written: true, reason: 'terminalBlocked', warnings: [] }),
    ).toMatchObject({
      kind: 'heldWritten',
      clearDraft: true,
      showTerminal: true,
    });
  });

  it('words every hold reason and falls back for new ones', () => {
    for (const reason of [
      'notStarted',
      'decisionOpen',
      'answeredInTerminal',
      'dialog',
      'notification',
      'terminalBlocked',
      'usageLimit',
      'vimMode',
      'terminalInput',
      'bridgeSilent',
      'customKeybindings',
      'working',
      'notRunning',
    ])
      expect(holdReason(reason), reason).not.toBe('composer.hold.other');
    expect(holdReason('somethingNew')).toBe('composer.hold.other');
    expect(holdReason(null)).toBe('composer.hold.other');
  });

  it('passes send warnings through, deduplicated', () => {
    expect(sendWarnings({ warnings: ['shellMode', 'trailingBackslash', 'x', 'y'] })).toEqual([
      'composer.warning.shellMode',
      'composer.warning.trailingBackslash',
      'composer.warning.other',
    ]);
    expect(sendWarnings({ warnings: [] })).toEqual([]);
  });

  it('offers Send now and Interrupt only in the right states', () => {
    expect(gateLooksOpen({ state: 'idle' })).toBe(true);
    expect(gateLooksOpen({ state: 'working' })).toBe(false);
    expect(gateLooksOpen({ state: 'blocked', kind: 'permission' })).toBe(false);
    expect(canInterrupt({ state: 'working' })).toBe(true);
    expect(canInterrupt({ state: 'idle' })).toBe(false);
    expect(canInterrupt(null)).toBe(false);
  });

  it('maps composer keys (brief 8.7)', () => {
    const k = (init: Partial<KeyboardEvent>) =>
      ({
        key: '',
        code: '',
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        metaKey: false,
        isComposing: false,
        ...init,
      }) as KeyboardEvent;
    expect(composerKey(k({ key: 'Enter' }), null)).toBe('send');
    expect(composerKey(k({ key: 'Enter', shiftKey: true }), null)).toBe('newline');
    expect(composerKey(k({ key: 'j', code: 'KeyJ', ctrlKey: true }), null)).toBe('newline');
    expect(composerKey(k({ key: 'Enter', isComposing: true }), null)).toBeNull();
    expect(composerKey(k({ key: 'Escape' }), { state: 'working' })).toBe('interrupt');
    expect(composerKey(k({ key: 'Escape' }), { state: 'idle' })).toBeNull();
    expect(composerKey(k({ key: 'a' }), null)).toBeNull();
  });
});

describe('session pills and refusals (spec 5)', () => {
  it('shows the live state', () => {
    expect(sessionPill({ status: { state: 'starting' }, running: true, exitCode: null })).toBe('starting');
    expect(sessionPill({ status: { state: 'working' }, running: true, exitCode: null })).toBe('working');
    expect(
      sessionPill({ status: { state: 'blocked', kind: 'permission' }, running: true, exitCode: null }),
    ).toBe('needsYou');
    expect(sessionPill({ status: { state: 'idle' }, running: true, exitCode: null })).toBe('idle');
    expect(sessionPill({ status: { state: 'idle' }, running: false, exitCode: null })).toBe('stopped');
    expect(sessionPill({ status: { state: 'failed' }, running: false, exitCode: 1 })).toBe('error');
    expect(sessionPill({ status: { state: 'exited' }, running: false, exitCode: 0 })).toBe('exited');
    expect(sessionPill({ status: { state: 'exited' }, running: false, exitCode: 3 })).toBe('error');
    // A stored "working" row without a process is not working.
    expect(sessionPill({ status: { state: 'working' }, running: false, exitCode: null })).toBe('stopped');
  });

  it('words each refusal from its code and keeps the exact reason', () => {
    const r = (code: string) => refusalOf({ kind: 'refused', code, message: `detail ${code}` });
    expect(r('noInstallation')).toMatchObject({ kind: 'cliMissing', action: 'openCli' });
    expect(r('belowGate')).toMatchObject({ kind: 'belowGate', action: 'openCli' });
    expect(r('identityMismatch')).toMatchObject({ kind: 'identity', detail: 'detail identityMismatch' });
    expect(r('bridgeUnavailable')).toMatchObject({ kind: 'bridge', action: 'retry' });
    expect(r('notSignedIn')).toMatchObject({ kind: 'notSignedIn', action: 'signIn' });
    expect(r('profileBusy')).toMatchObject({ kind: 'busy', action: null });
    expect(r('whatever')).toMatchObject({ kind: 'other' });
    expect(refusalOf(notConnectedError)).toMatchObject({ kind: 'runtimeMissing', action: null });
  });
});

const notConnectedError = { kind: 'unavailable' as const, code: 'runtimeMissing', message: 'x' };

function event(seq: number, kind: SessionEvent['kind'], payload: SessionEvent['payload'] = {}): SessionEvent {
  return { seq, ts: 0, sessionId: 's1', turnId: null, itemId: null, kind, payload, source: 'app', raw: null };
}

const card: InteractionRequest = {
  id: 'r1',
  sessionId: 's1',
  itemId: null,
  kind: { type: 'permission' },
  title: 'Bash',
  payload: {},
  options: [{ id: 'allow-once', label: 'Allow once', kind: 'allowOnce', scope: null, detail: null }],
  form: null,
  expiresAt: null,
};

function runtime(over: Partial<Runtime['sessions']> = {}, answer = vi.fn(async () => ok(null))) {
  let handler: EventsHandler = () => {};
  const terminal = new BufferedTerminal({ write: vi.fn(), resize: vi.fn(), close: vi.fn() }, 't1');
  const sendText = vi.fn(async (): Promise<Result<SendResult>> =>
    ok({ outcome: 'sent', written: true, reason: null, warnings: [] }),
  );
  const rt: Runtime = {
    ...notConnected,
    available: true,
    sessions: {
      ...notConnected.sessions,
      start: vi.fn(async (_p, _a, _s, onEvents) => {
        handler = onEvents;
        return ok({ sessionId: 's1', terminal });
      }),
      sendText,
      interrupt: vi.fn(async () => ok(null)),
      stop: vi.fn(async () => ok({ exited: false })),
      ...over,
    },
    interactions: { open: vi.fn(async () => ok([])), answer },
  };
  return { rt, emit: (batch: SessionEvent[]) => handler(batch), sendText, answer };
}

describe('SessionsStore', () => {
  const hooks = () => ({ reloadSessions: vi.fn(async () => {}), patchSession: vi.fn() });

  it('starts a chat, keeps the typed text as its draft and sends nothing', async () => {
    const { rt, sendText } = runtime();
    const h = hooks();
    const store = new SessionsStore(() => rt, h);
    const id = await store.start('p1', 'a1', '  fix the build  ', { cols: 100, rows: 30 });
    expect(id).toBe('s1');
    const live = store.get('s1');
    expect(live?.draft).toBe('fix the build');
    expect(live?.running).toBe(true);
    expect(live?.status).toEqual({ state: 'starting' });
    expect(sendText).not.toHaveBeenCalled();
    expect(h.reloadSessions).toHaveBeenCalled();
  });

  it('keeps a refused start as the reason, with no chat', async () => {
    const { rt } = runtime({
      start: vi.fn(async () => ({
        status: 'error' as const,
        error: { kind: 'refused' as const, code: 'notSignedIn', message: 'no sign-in' },
      })),
    });
    const store = new SessionsStore(() => rt, hooks());
    expect(await store.start('p1', 'a1', '', { cols: 80, rows: 24 })).toBeNull();
    expect(store.startError?.code).toBe('notSignedIn');
    expect(store.live.size).toBe(0);
  });

  it('applies events: status, title, cards; dedupes replayed seqs', async () => {
    const { rt, emit } = runtime();
    const h = hooks();
    const store = new SessionsStore(() => rt, h);
    await store.start('p1', 'a1', '', { cols: 80, rows: 24 });
    emit([
      event(1, { type: 'statusChanged' }, { status: { state: 'blocked', kind: 'permission' } }),
      event(2, { type: 'other', value: 'terminalTitle' }, { title: ' Fix CI ' }),
      event(3, { type: 'interactionOpened' }, { request: card as never }),
    ]);
    emit([event(3, { type: 'interactionOpened' }, { request: card as never })]);
    const live = store.get('s1');
    expect(live?.status).toEqual({ state: 'blocked', kind: 'permission' });
    expect(live?.title).toBe('Fix CI');
    expect(live?.cards).toHaveLength(1);
    expect(store.inbox.map((c) => c.request.id)).toEqual(['r1']);
    expect(live?.timeline.map((e) => e.seq)).toEqual([1, 3]);
    expect(h.patchSession).toHaveBeenCalledWith('s1', { openInteractions: 1 });
  });

  it('answers a card only on the call, and turns it read-only', async () => {
    const { rt, emit, answer } = runtime();
    const store = new SessionsStore(() => rt, hooks());
    await store.start('p1', 'a1', '', { cols: 80, rows: 24 });
    emit([event(1, { type: 'interactionOpened' }, { request: card as never })]);
    expect(answer).not.toHaveBeenCalled();
    expect(await store.answer('r1', { optionId: 'allow-once', formValues: null, message: null })).toBe(true);
    expect(store.card('r1')).toMatchObject({ status: 'answered', answeredWith: 'allow-once' });
    // Read-only now: a second answer is refused locally.
    expect(await store.answer('r1', HAND_BACK)).toBe(false);
    expect(answer).toHaveBeenCalledTimes(1);
    expect(store.inbox).toHaveLength(0);
  });

  it('closes cards on timeout, terminal answers and session end', async () => {
    const { rt, emit } = runtime();
    const store = new SessionsStore(() => rt, hooks());
    await store.start('p1', 'a1', '', { cols: 80, rows: 24 });
    const other = { ...card, id: 'r2' };
    const third = { ...card, id: 'r3' };
    emit([
      event(1, { type: 'interactionOpened' }, { request: card as never }),
      event(2, { type: 'interactionOpened' }, { request: other as never }),
      event(3, { type: 'interactionOpened' }, { request: third as never }),
      event(4, { type: 'interactionClosed' }, { requestId: 'r1', reason: 'closed' }),
      event(5, { type: 'interactionClosed' }, { requestId: 'r2', reason: 'expired' }),
      event(6, { type: 'processExited' }, { exitCode: 0, stopRequested: true }),
    ]);
    expect(store.card('r1')?.status).toBe('answeredInTerminal');
    expect(store.card('r2')?.status).toBe('expired');
    expect(store.card('r3')?.status).toBe('sessionEnded');
    const live = store.get('s1');
    expect(live?.running).toBe(false);
    expect(live?.exitCode).toBe(0);
    expect(live?.status).toEqual({ state: 'exited' });
  });

  it('a hand-back answer is a null option', async () => {
    const { rt, emit, answer } = runtime();
    const store = new SessionsStore(() => rt, hooks());
    await store.start('p1', 'a1', '', { cols: 80, rows: 24 });
    emit([event(1, { type: 'interactionOpened' }, { request: card as never })]);
    await store.answer('r1', HAND_BACK);
    expect(answer).toHaveBeenCalledWith('r1', { optionId: null, formValues: null, message: null });
    expect(store.card('r1')?.status).toBe('handedBack');
  });

  it('a refused answer of a closed request goes read-only; other errors stay answerable', async () => {
    const answer = vi
      .fn()
      .mockResolvedValueOnce({ status: 'error', error: { kind: 'refused', code: 'platform', message: 'io' } })
      .mockResolvedValueOnce({
        status: 'error',
        error: { kind: 'notFound', code: 'notOpen', message: 'gone' },
      });
    const { rt, emit } = runtime({}, answer);
    const store = new SessionsStore(() => rt, hooks());
    await store.start('p1', 'a1', '', { cols: 80, rows: 24 });
    emit([event(1, { type: 'interactionOpened' }, { request: card as never })]);
    expect(await store.answer('r1', HAND_BACK)).toBe(false);
    expect(store.card('r1')).toMatchObject({ status: 'open', error: { message: 'io' } });
    expect(await store.answer('r1', HAND_BACK)).toBe(false);
    expect(store.card('r1')?.status).toBe('expired');
  });

  it('sends the draft on the call and applies the outcome', async () => {
    const { rt, sendText } = runtime();
    const store = new SessionsStore(() => rt, hooks());
    await store.start('p1', 'a1', 'hello', { cols: 80, rows: 24 });
    const outcome = await store.send('s1');
    expect(sendText).toHaveBeenCalledWith('s1', 'hello');
    expect(outcome?.kind).toBe('sent');
    expect(store.get('s1')?.draft).toBe('');
    // An empty draft sends nothing.
    expect(await store.send('s1')).toBeNull();
    expect(sendText).toHaveBeenCalledTimes(1);
  });

  it('keeps the draft when the gate holds it', async () => {
    const { rt, sendText } = runtime();
    sendText.mockResolvedValueOnce(
      ok({ outcome: 'held', written: false, reason: 'decisionOpen', warnings: [] }),
    );
    const store = new SessionsStore(() => rt, hooks());
    await store.start('p1', 'a1', 'later', { cols: 80, rows: 24 });
    const outcome = await store.send('s1');
    expect(outcome).toMatchObject({ kind: 'held', showTerminal: true });
    expect(store.get('s1')?.draft).toBe('later');
  });

  it('a graceful stop that leaves the CLI running offers End process', async () => {
    const { rt } = runtime();
    const store = new SessionsStore(() => rt, hooks());
    await store.start('p1', 'a1', '', { cols: 80, rows: 24 });
    await store.stop('s1', false);
    expect(store.get('s1')?.stillRunning).toBe(true);
    expect(rt.sessions.stop).toHaveBeenCalledWith('s1', false);
  });

  it('restores nothing without a runtime', async () => {
    const store = new SessionsStore(() => notConnected, hooks());
    await store.restore();
    expect(store.live.size).toBe(0);
    expect(store.available).toBe(false);
  });
});
