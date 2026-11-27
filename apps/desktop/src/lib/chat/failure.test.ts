// The one line a turn that ended badly ends with (docs/design/redesign/chat.md 2.7): every cause
// has its words and at most one thing to do; a limit has its time and nothing to do; the CLI's
// sentence stands under the line; a process that ended in a turn is a line too, an app exit and a
// stop are "Stopped".

import { describe, expect, it } from 'vitest';
import { i18n } from '$lib/i18n/index.svelte';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, FAIL_CAUSES, type ChatEvent, type FailCause } from './events';
import { lineOf, type LineContext } from './failure';
import { ChatTimeline, FailedItem, type Failure } from './timeline.svelte';
import { splitTurns, viewRows } from './turns';

const NOW = new Date(2026, 10, 25, 14, 0).getTime();
const ctx: LineContext = { t: i18n.t, now: NOW, account: 'Work', model: 'Opus 5.5', movedTo: null };
const failure = (cause: FailCause, over: Partial<Failure> = {}): Failure => ({
  cause,
  subtype: 'error_during_execution',
  message: 'The CLI says so.',
  limit: null,
  reason: null,
  details: '',
  ...over,
});

let seq = 0;
function ev(kind: string, payload: Record<string, Value> = {}): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: seq * 1000,
    sessionId: 's1',
    turnId: null,
    itemId: null,
    kind: { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
  };
}
const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);

describe('the line of a failed turn', () => {
  it('has words and one action for every cause', () => {
    const lines = Object.fromEntries(
      FAIL_CAUSES.map((cause) => {
        const line = lineOf(failure(cause), ctx);
        return [cause, [line.text, line.action]];
      }),
    );
    expect(lines).toEqual({
      limit: ['Limit reached', null],
      auth: ['Work is signed out', 'signIn'],
      overloaded: ['Claude is busy', 'retry'],
      contextFull: ['The context is full', 'compact'],
      modelNotFound: ['The model Opus 5.5 is not available', 'model'],
      network: ['No connection to Claude', 'retry'],
      maxTurns: ['Stopped at the turn limit', null],
      budget: ['Stopped at the budget', null],
      start: ['Claude did not start', 'retry'],
      exit: ['Claude stopped', 'retry'],
      other: ['The turn failed', 'retry'],
    });
    // The CLI's own sentence stands under every line but a limit's.
    expect(lineOf(failure('auth'), ctx).says).toBe('The CLI says so.');
    expect(lineOf(failure('limit'), ctx).says).toBe('');
  });

  it('gives a limit its window and time, and never anything to do', () => {
    const at = (h: number, day = 25) => new Date(2026, 10, day, h, 0).getTime();
    const limit = (window: string | null, resetsAt: number | null) =>
      lineOf(failure('limit', { limit: { window, resetsAt } }), { ...ctx, movedTo: 'Personal' });
    expect(limit('five_hour', at(21))).toEqual({
      icon: 'clock',
      text: 'Limit reached until 21:00',
      says: '',
      details: '',
      action: null,
    });
    expect(limit('seven_day', at(21, 27)).text).toBe('Weekly limit reached until Fri 21:00');
    expect(limit('seven_day_opus', at(21, 27)).text).toBe('Opus limit reached until Fri 21:00');
    expect(limit('seven_day', at(9, 28)).text).toBe('Weekly limit reached until Sat 09:00');
    expect(limit('five_hour', new Date(2026, 11, 8, 9, 0).getTime()).text).toBe('Limit reached until Dec 8');
    expect(limit(null, null).text).toBe('Limit reached');
    expect(limit('credits', null).text).toBe('The plan’s included usage is used up');
    for (const window of ['five_hour', 'seven_day', 'credits', null])
      expect(limit(window, at(21)).action, String(window)).toBeNull();
  });

  it('says how a start failed: the conversation is gone, a move did not continue, a branch was not made', () => {
    // What the CLI lost goes on as a summary, in the chat's own account.
    expect(lineOf(failure('start', { reason: 'conversationNotFound' }), ctx)).toMatchObject({
      text: 'Claude no longer has this conversation',
      action: 'handOff',
    });
    expect(
      lineOf(failure('start', { subtype: 'continueFailed' }), { ...ctx, movedTo: 'Personal' }),
    ).toMatchObject({
      text: 'Claude did not continue this chat in Personal',
      action: null,
    });
    expect(lineOf(failure('start', { subtype: 'forkFailed' }), ctx).action).toBe('newChat');
    // The move was taken back (plan R11): the line names the account it went to, from its own
    // event, and offers that account the summary.
    const refused = failure('start', {
      subtype: 'continueFailed',
      account: { id: 'pers1234', name: 'Claude Personal' },
    });
    expect(lineOf(refused, { ...ctx, movedTo: null })).toMatchObject({
      text: 'Claude did not continue this chat in Claude Personal',
      action: 'handOff',
    });
  });
});

describe('a turn that ends without its result', () => {
  it('is "Claude stopped" when its process exits in it, with what it printed', () => {
    const t = new ChatTimeline((run) => run());
    t.apply(
      events(
        ev('vendorSessionStarted', { model: 'opus' }),
        ev('userPrompt', { text: 'go', attachments: [] }),
        ev('toolCallStarted', { toolUseId: 'b1', name: 'Bash', kind: 'bash', input: { command: 'x' } }),
        ev('processExited', { exitCode: 3, stopRequested: false, error: 'panic: out of memory' }),
      ),
    );
    const end = t.items.at(-1);
    if (!(end instanceof FailedItem)) throw new Error(`no failed end: ${end?.kind}`);
    const line = lineOf(end.failure, ctx);
    expect(line.text).toBe('Claude stopped');
    expect(line.action).toBe('retry');
    expect(line.details).toContain('panic: out of memory');
    // Before the CLI said it started, the same exit is a start that failed.
    const early = new ChatTimeline((run) => run());
    early.apply(
      events(
        ev('userPrompt', { text: 'go', attachments: [] }),
        ev('processExited', { exitCode: 1, error: 'bad flag' }),
      ),
    );
    const first = early.items.at(-1);
    expect(first instanceof FailedItem && lineOf(first.failure, ctx).text).toBe('Claude did not start');
  });

  it('is "Stopped" when the user stopped it or the app closed', () => {
    const stops: Record<string, Value>[] = [
      { exitCode: 0, stopRequested: true },
      { exitCode: 0, stopRequested: false, appExit: true },
    ];
    for (const payload of stops) {
      const t = new ChatTimeline((run) => run());
      t.apply(events(ev('userPrompt', { text: 'go', attachments: [] }), ev('processExited', payload)));
      expect(t.items.at(-1)?.kind, JSON.stringify(payload)).toBe('stopped');
    }
  });

  it('ends nothing when the runtime restarts an idle process for the message just sent', () => {
    const t = new ChatTimeline((run) => run());
    t.apply(
      events(
        ev('userPrompt', { text: 'first', attachments: [] }),
        ev('agentText', { messageId: 'm1', blockIndex: 0, text: 'One.' }),
        ev('turnCompleted', { durationMs: 1, usage: {} }),
        ev('statusChanged', { state: 'idle' }),
      ),
    );
    // Send: the bubble shows at once; the runtime closes the process launched before Bypass was
    // turned on and starts a new one, which takes the message.
    t.addLocal('second', [], 10_000);
    t.apply(
      events(
        ev('notification', {
          message: 'Restarting this chat: Bypass permissions was turned on.',
          level: 'notice',
          source: 'monolith',
          code: 'bypassRestart',
        }),
        ev('processExited', { exitCode: 0, stopRequested: true }),
        ev('processStarted', {}),
        ev('userPrompt', { text: 'second', attachments: [], queued: false }),
        ev('agentText', { messageId: 'm2', blockIndex: 0, text: 'Two.' }),
        ev('turnCompleted', { durationMs: 1, usage: {} }),
      ),
    );
    const rows = viewRows({
      items: t.items,
      running: false,
      open: { has: () => false },
      held: () => false,
      card: () => undefined,
      confirmed: () => false,
      live: () => null,
      waiting: () => false,
    });
    expect(rows.map((r) => (r.kind === 'line' ? `line:${r.line.kind}` : r.kind))).toEqual([
      'user',
      'text',
      'user',
      'line:restart',
      'text',
      'foot',
    ]);
    // The reply is the turn of the message it answers.
    const turns = splitTurns(t.items);
    expect(turns).toHaveLength(2);
    expect(turns[1]?.messages.map((m) => m.text)).toEqual(['second']);
    expect(t.items.some((i) => i.kind === 'stopped')).toBe(false);
  });

  it('ends the turn of a confirmed message whose process exits before it answered', () => {
    const t = new ChatTimeline((run) => run());
    const local = t.addLocal('go', [], 1000);
    t.apply(events(ev('userPrompt', { text: 'go', attachments: [] }), ev('processExited', { exitCode: 1 })));
    expect(local.pending).toBe(false);
    expect(t.items.at(-1)).toBeInstanceOf(FailedItem);
    // Exited before the runtime took it: the send's refusal says so, the turn stays the view's.
    const early = new ChatTimeline((run) => run());
    early.addLocal('go', [], 1000);
    early.apply(events(ev('processExited', { exitCode: 1, error: 'bad flag' })));
    expect(early.items.map((i) => i.kind)).toEqual(['user']);
    expect(early.turnOpen).toBe(true);
  });

  it('ends nothing when the process exits between turns', () => {
    const t = new ChatTimeline((run) => run());
    t.apply(
      events(
        ev('userPrompt', { text: 'go', attachments: [] }),
        ev('turnCompleted', { durationMs: 1, usage: {} }),
        ev('processExited', { exitCode: 0, idleExit: true }),
      ),
    );
    expect(t.items.map((i) => i.kind)).toEqual(['user', 'turn']);
  });
});
