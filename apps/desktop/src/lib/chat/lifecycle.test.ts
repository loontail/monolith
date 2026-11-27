// The session commands sent as the user's visible message, the goal chip, the withdrawn
// queued bubble; hard constraint 5 for every word of a chat's lifecycle.

import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { lifecycle } from '$lib/i18n/en/lifecycle';
import { chatEvent, type ChatEvent } from './events';
import { compactText, GOAL_CLEAR_TEXT, goalAfter } from './lifecycle';
import { ChatTimeline } from './timeline.svelte';

let seq = 0;
function ev(kind: string, payload: Record<string, Value> = {}, itemId: string | null = null): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: seq * 1000,
    sessionId: 's1',
    turnId: null,
    itemId,
    kind: ['userPrompt', 'agentText', 'turnCompleted'].includes(kind)
      ? ({ type: kind } as SessionEvent['kind'])
      : { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
  };
}
const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);

describe('session commands as the user’s visible message', () => {
  it('Compact sends exactly the dialog’s text', () => {
    expect(compactText('')).toBe('/compact');
    expect(compactText('   ')).toBe('/compact');
    expect(compactText('  keep the API notes ')).toBe('/compact keep the API notes');
    expect(compactText('line one\nline two')).toBe('/compact line one\nline two');
    expect(GOAL_CLEAR_TEXT).toBe('/goal clear');
  });

  it('the goal follows what the user typed', () => {
    expect(goalAfter('/goal all tests pass')).toBe('all tests pass');
    expect(goalAfter('  /goal   tests pass  ')).toBe('tests pass');
    expect(goalAfter('/goal')).toBeUndefined();
    for (const alias of ['clear', 'stop', 'off', 'reset', 'none', 'CANCEL'])
      expect(goalAfter(`/goal ${alias}`)).toBeNull();
    expect(goalAfter('/clear')).toBeNull();
    expect(goalAfter('/clear old work')).toBeNull();
    expect(goalAfter('/goals are nice')).toBeUndefined();
    expect(goalAfter('please /goal x')).toBeUndefined();
    expect(goalAfter(`/goal ${'x'.repeat(5000)}`)?.length).toBe(4000);
  });
});

describe('the timeline', () => {
  it('shows a goal from a typed /goal until it is cleared, also in a replay', () => {
    const t = new ChatTimeline((run) => run());
    t.apply(events(ev('userPrompt', { text: '/goal all tests pass', attachments: [] }, 'u1')));
    expect(t.goal).toBe('all tests pass');
    t.apply(events(ev('userPrompt', { text: 'and also the docs', attachments: [] }, 'u2')));
    expect(t.goal).toBe('all tests pass');
    t.apply(events(ev('userPrompt', { text: '/goal clear', attachments: [] }, 'u3')));
    expect(t.goal).toBeNull();
    t.apply(events(ev('userPrompt', { text: '/goal lint is clean', attachments: [] }, 'u4')));
    t.apply(events(ev('userPrompt', { text: '/clear', attachments: [] }, 'u5')));
    expect(t.goal).toBeNull();
  });

  it('a taken-back queued bubble goes after the receipt; one Stop dropped stays, marked', () => {
    const t = new ChatTimeline((run) => run());
    t.apply(
      events(
        ev('userPrompt', { text: 'slow story', attachments: [], queued: false }, 'u1'),
        ev('userPrompt', { text: 'and then this', attachments: [], queued: true }, 'u2'),
        ev('userPrompt', { text: 'never mind', attachments: [], queued: true }, 'u3'),
      ),
    );
    expect(t.queued.map((i) => i.text)).toEqual(['and then this', 'never mind']);
    t.apply(events(ev('messagesCancelled', { itemIds: ['u2'], reason: 'takenBack' })));
    expect(t.queued.map((i) => i.text)).toEqual(['never mind']);
    t.apply(events(ev('messagesCancelled', { itemIds: ['u3'] })));
    expect(t.queued.map((i) => [i.text, i.cancelled])).toEqual([['never mind', true]]);
    // Send now: the old bubble goes and the new message joins the conversation.
    const s = new ChatTimeline((run) => run());
    s.apply(
      events(
        ev('userPrompt', { text: 'slow story', attachments: [], queued: false }, 'u1'),
        ev('userPrompt', { text: 'do this first', attachments: [], queued: true }, 'u2'),
        ev('messagesCancelled', { itemIds: ['u2'], reason: 'sendNow' }),
        ev('userPrompt', { text: 'do this first', attachments: [], queued: false, priority: 'now' }, 'u9'),
      ),
    );
    expect(s.queued).toEqual([]);
    const users = s.items.filter((i) => i.kind === 'user').map((i) => (i.kind === 'user' ? i.itemId : null));
    expect(users).toEqual(['u1', 'u9']);
  });

  it('a turn the CLI stopped for a Send now ends before that message, which runs on', () => {
    const t = new ChatTimeline((run) => run());
    t.apply(
      events(
        ev('userPrompt', { text: 'slow story', attachments: [], queued: false }, 'u1'),
        ev('agentText', { messageId: 'm1', blockIndex: 0, text: 'Once upon' }),
        ev('userPrompt', { text: 'do this first', attachments: [], queued: true }, 'u2'),
        ev('messagesCancelled', { itemIds: ['u2'], reason: 'sendNow' }),
        ev('userPrompt', { text: 'do this first', attachments: [], queued: false, priority: 'now' }, 'u9'),
        ev('turnFailed', { subtype: 'error_during_execution', interrupted: true, sendNow: true }),
        ev('agentText', { messageId: 'm2', blockIndex: 0, text: 'Done first.' }),
      ),
    );
    const order = t.items.map((i) => (i.kind === 'user' ? `user:${i.text}` : i.kind));
    expect(order).toEqual(['user:slow story', 'text', 'stopped', 'user:do this first', 'text']);
    // The message's turn is open and the CLI's: its answer and its end belong to it.
    expect(t.turnOpen).toBe(true);
    t.apply(events(ev('turnCompleted', { durationMs: 10 })));
    expect(t.items.map((i) => i.kind).slice(-2)).toEqual(['text', 'turn']);
    // A replay: the stopped turn's cut text was stored after the message (no deltas then).
    const r = new ChatTimeline((run) => run());
    r.apply(
      events(
        ev('userPrompt', { text: 'slow story', attachments: [], queued: false }, 'u1'),
        ev('userPrompt', { text: 'do this first', attachments: [], queued: false, priority: 'now' }, 'u9'),
        ev('agentText', { messageId: 'm1', blockIndex: 0, text: 'Once upon', interrupted: true }),
        ev('turnFailed', { subtype: 'error_during_execution', interrupted: true, sendNow: true }),
        ev('agentText', { messageId: 'm2', blockIndex: 0, text: 'Done first.' }),
      ),
    );
    expect(r.items.map((i) => (i.kind === 'text' ? i.text : i.kind))).toEqual([
      'user',
      'Once upon',
      'stopped',
      'user',
      'Done first.',
    ]);
    // A plain Stop of a turn still ends at the end.
    const s = new ChatTimeline((run) => run());
    s.apply(
      events(
        ev('userPrompt', { text: 'slow story', attachments: [], queued: false }, 'u1'),
        ev('turnFailed', { subtype: 'error_during_execution', interrupted: true }),
      ),
    );
    expect(s.items.map((i) => i.kind)).toEqual(['user', 'stopped']);
  });

  const shown = (t: ChatTimeline) =>
    t.items.map((i) => (i.kind === 'text' ? i.text : i.kind === 'user' ? `user:${i.text}` : i.kind));

  it('a Send now the running turn read stopped nothing: that turn ends as it ends', () => {
    const read = (end: SessionEvent) => {
      const t = new ChatTimeline((run) => run());
      t.apply(
        events(
          ev('userPrompt', { text: 'slow story', attachments: [], queued: false }, 'u1'),
          ev('agentText', { messageId: 'm1', blockIndex: 0, text: 'Once upon' }),
          ev('userPrompt', { text: 'do this first', attachments: [], queued: false, priority: 'now' }, 'u9'),
          ev('agentText', { messageId: 'm2', blockIndex: 0, text: 'Sure, doing it first' }),
          end,
          ev('status', { state: 'idle' }),
        ),
      );
      return t;
    };
    // The user's Stop: the runtime marks no `sendNow`, and the line ends the turn where it is.
    const stopped = read(ev('turnFailed', { subtype: 'error_during_execution', interrupted: true }));
    const order = ['user:slow story', 'Once upon', 'user:do this first', 'Sure, doing it first'];
    expect(shown(stopped)).toEqual([...order, 'stopped']);
    expect(stopped.turnOpen).toBe(false);
    // The idle process ends later: nothing more stops.
    stopped.apply(events(ev('processExited', { idleExit: true, exitCode: 0 })));
    expect(shown(stopped)).toEqual([...order, 'stopped']);
    // A limit: its line, with its limit.
    const limited = read(
      ev('turnFailed', {
        subtype: 'api_error',
        cause: 'limit',
        limit: { resetsAt: 1_800_000_000, window: 'session' },
        message: 'You have hit your session limit',
      }),
    );
    expect(shown(limited)).toEqual([...order, 'failed']);
    const end = limited.items.at(-1);
    if (end?.kind !== 'failed') throw new Error('the turn has no failure line');
    expect([end.failure.cause, end.failure.limit?.window]).toEqual(['limit', 'session']);
    expect(limited.turnOpen).toBe(false);
  });

  it('a replayed Send now keeps the next turn’s own cut text after its message', () => {
    // The next turn was stopped too: its cut text is its own, after the message.
    const t = new ChatTimeline((run) => run());
    t.apply(
      events(
        ev('userPrompt', { text: 'slow story', attachments: [], queued: false }, 'u1'),
        ev('userPrompt', { text: 'do this first', attachments: [], queued: false, priority: 'now' }, 'u9'),
        ev('agentText', { messageId: 'm1', blockIndex: 0, text: 'Once upon', interrupted: true }),
        ev('turnFailed', { subtype: 'error_during_execution', interrupted: true, sendNow: true }),
        ev('agentText', { messageId: 'm2', blockIndex: 0, text: 'Doing it', interrupted: true }),
        ev('turnFailed', { subtype: 'error_during_execution', interrupted: true }),
      ),
    );
    expect(shown(t)).toEqual([
      'user:slow story',
      'Once upon',
      'stopped',
      'user:do this first',
      'Doing it',
      'stopped',
    ]);
    expect(t.turnOpen).toBe(false);
    // Two Send nows in a row: each stopped the turn before it.
    const r = new ChatTimeline((run) => run());
    r.apply(
      events(
        ev('userPrompt', { text: 'slow story', attachments: [], queued: false }, 'u1'),
        ev('userPrompt', { text: 'do this first', attachments: [], queued: false, priority: 'now' }, 'u9'),
        ev('agentText', { messageId: 'm1', blockIndex: 0, text: 'Once upon', interrupted: true }),
        ev('turnFailed', { subtype: 'error_during_execution', interrupted: true, sendNow: true }),
        ev('userPrompt', { text: 'no, this', attachments: [], queued: false, priority: 'now' }, 'u10'),
        ev('agentText', { messageId: 'm2', blockIndex: 0, text: 'Doing it', interrupted: true }),
        ev('turnFailed', { subtype: 'error_during_execution', interrupted: true, sendNow: true }),
        ev('agentText', { messageId: 'm3', blockIndex: 0, text: 'This, then.' }),
        ev('turnCompleted', { durationMs: 10 }),
      ),
    );
    expect(shown(r)).toEqual([
      'user:slow story',
      'Once upon',
      'stopped',
      'user:do this first',
      'Doing it',
      'stopped',
      'user:no, this',
      'This, then.',
      'turn',
    ]);
    expect(r.turnOpen).toBe(false);
  });

  it('a message sent mid-turn joins the conversation when Claude reads it', () => {
    const t = new ChatTimeline((run) => run());
    t.apply(
      events(
        ev('userPrompt', { text: 'list them', attachments: [], queued: false }, 'u1'),
        ev('agentText', { messageId: 'm1', blockIndex: 0, text: 'Listing.' }),
        ev('userPrompt', { text: 'skip the last', attachments: [], queued: true }, 'u2'),
      ),
    );
    expect(t.queued.map((i) => i.itemId)).toEqual(['u2']);
    t.apply(
      events(
        ev('messagesStarted', { itemIds: ['u2', 'unknown'] }),
        ev('agentText', { messageId: 'm2', blockIndex: 0, text: 'Skipped it.' }),
      ),
    );
    expect(t.queued).toEqual([]);
    const order = t.items.map((i) => (i.kind === 'user' ? i.itemId : i.kind === 'text' ? i.text : i.kind));
    expect(order).toEqual(['u1', 'Listing.', 'u2', 'Skipped it.']);
    expect(t.turnOpen).toBe(true);
    // Again, or after its turn ended: nothing moves.
    t.apply(events(ev('messagesStarted', { itemIds: ['u2'] }), ev('turnCompleted', {})));
    expect(t.items.filter((i) => i.kind === 'user')).toHaveLength(2);
  });
});

describe('the lifecycle words', () => {
  it('hard constraint 5: no lifecycle text offers another account', () => {
    const account = /another account|other account|switch account|move to|continue in|use account|sign in/iu;
    for (const [key, text] of Object.entries(lifecycle.strings)) expect(text, key).not.toMatch(account);
  });
});
