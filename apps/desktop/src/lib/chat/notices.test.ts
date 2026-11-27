// W2-04 in the timeline: what the CLI tells the chat besides the conversation (refusals, the
// restarts that ask approvals again; other notices are the Context Log's), a refused start, an
// interrupted partial and its mark, a queued message that keeps the turn open, and the messages
// Stop cancelled.

import { describe, expect, it } from 'vitest';
import { i18n } from '$lib/i18n/index.svelte';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from './events';
import { lineOf } from './failure';
import { ChatTimeline, FailedItem, NoticeItem, TextItem, UserItem } from './timeline.svelte';

let seq = 0;
const VARIANTS = new Set([
  'userPrompt',
  'agentText',
  'agentTextDelta',
  'turnCompleted',
  'turnFailed',
  'notification',
]);

function ev(
  kind: string,
  payload: Record<string, Value> = {},
  extra: Partial<SessionEvent> = {},
): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: seq * 1000,
    sessionId: 's1',
    turnId: null,
    itemId: null,
    kind: VARIANTS.has(kind) ? ({ type: kind } as SessionEvent['kind']) : { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
    ...extra,
  };
}

const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);

function timeline(): { t: ChatTimeline; frame: () => void } {
  const queue: (() => void)[] = [];
  const t = new ChatTimeline((run) => queue.push(run));
  return { t, frame: () => queue.splice(0).forEach((run) => run()) };
}

const prompt = (text: string, id: string, queued = false) =>
  ev('userPrompt', { text, attachments: [], queued }, { itemId: id });
const delta = (text: string) =>
  ev('agentTextDelta', { messageId: 'm1', blockIndex: 0, delta: text }, { seq: 0 });
const interruptedText = (text: string) =>
  ev('agentText', { messageId: 'm1', blockIndex: 0, text, interrupted: true }, { itemId: 'm1:0' });
const failed = () => ev('turnFailed', { subtype: 'error_during_execution', message: '', interrupted: true });
const completed = (queuedTurns = 0) =>
  ev('turnCompleted', { durationMs: 10, numTurns: 1, usage: {}, lastAssistantMessage: '', queuedTurns });

/** What the conversation holds, top to bottom. */
function shown(t: ChatTimeline): string[] {
  return t.items.map((item) => {
    if (item instanceof NoticeItem)
      return `notice:${item.notice}${item.text ? `:${item.text}` : ''}${item.model ? ` (${item.model})` : ''}`;
    if (item instanceof TextItem) return `text:${item.text}${item.interrupted ? ' (interrupted)' : ''}`;
    if (item instanceof UserItem) return `user:${item.text}`;
    return item.kind;
  });
}

describe('a refused start (F14)', () => {
  const line = (payload: Parameters<typeof ev>[1]) => {
    const { t } = timeline();
    t.apply(events(ev('turnFailed', payload)));
    const item = t.items.at(-1);
    if (!(item instanceof FailedItem)) throw new Error('no failed row');
    return lineOf(item.failure, { t: i18n.t, now: 0, account: 'Main', model: 'opus', movedTo: null });
  };

  it('says that Claude did not start, and why when the CLI says it', () => {
    expect(
      line({
        subtype: 'error_during_execution',
        cause: 'start',
        message: 'No conversation found with session ID: x',
        startupFailureReason: 'conversationNotFound',
      }),
    ).toMatchObject({
      text: 'Claude no longer has this conversation',
      says: 'No conversation found with session ID: x',
      action: 'handOff',
    });
    expect(line({ subtype: 'error_during_execution', cause: 'start', message: 'Disk full' })).toMatchObject({
      text: 'Claude did not start',
      says: 'Disk full',
      action: 'retry',
    });
    // A turn that failed stays one; a cause the app does not know is "other".
    expect(line({ subtype: 'error_during_execution', message: 'boom' })).toMatchObject({
      text: 'The turn failed',
      action: 'retry',
    });
    expect(line({ subtype: 'x', cause: 'sandbox', message: 'boom' }).text).toBe('The turn failed');
  });
});

describe('notices (P12, P13, the CLI-version notice)', () => {
  it('are no rows of the conversation, but for the restarts that ask approvals again', () => {
    const { t } = timeline();
    const note = (message: string, code: string | null = null) =>
      ev('notification', { message, level: 'notice', source: 'notification', key: 'k1', code });
    t.apply(
      events(
        note('Background indexing finished'),
        note('Claude Code updated to 2.1.400; Monolith was verified with 2.1.330', 'cliVersionChanged'),
        note('Tools changed: the chat starts again', 'toolsRestart'),
      ),
    );
    t.apply(events(ev('chatEvicted', { forSessionId: 's2', forTitle: 'Fix the build' })));
    expect(shown(t)).toEqual([
      'notice:restart:Tools changed: the chat starts again',
      expect.stringMatching(/^notice:restart:Closed to make room for “Fix the build”/u),
    ]);
  });

  it('keeps a refusal, and the model that answered instead', () => {
    const { t } = timeline();
    t.apply(
      events(
        ev('modelRefusal', {
          fallback: true,
          originalModel: 'claude-opus-5-5',
          fallbackModel: 'claude-sonnet-5-5',
          message: 'claude-opus-5-5 declined this request; claude-sonnet-5-5 answers it instead.',
        }),
        ev('modelRefusal', { fallback: false, originalModel: 'claude-opus-5-5', message: '' }),
      ),
    );
    expect(shown(t)).toEqual([
      'notice:refusal:claude-opus-5-5 declined this request; claude-sonnet-5-5 answers it instead. (claude-sonnet-5-5)',
      'notice:refusal',
    ]);
  });
});

describe('an interrupted partial (STATUS "partial text lost after a reload")', () => {
  it('is the block’s final text, marked, with Stopped after it', () => {
    const { t, frame } = timeline();
    t.apply(events(prompt('slow story', 'u1'), delta('Fake reply'), delta(' to')));
    frame();
    t.apply(events(ev('interruptSent'), interruptedText('Fake reply to'), failed()));
    expect(shown(t)).toEqual(['user:slow story', 'text:Fake reply to (interrupted)', 'stopped']);
    expect(t.turnOpen).toBe(false);
  });

  it('keeps that order when the block arrives after the mark (its deltas never reached the view)', () => {
    const { t } = timeline();
    t.apply(events(prompt('slow story', 'u1'), failed(), interruptedText('Fake reply to')));
    expect(shown(t)).toEqual(['user:slow story', 'text:Fake reply to (interrupted)', 'stopped']);
  });

  it('survives a reload: the stored events alone rebuild it', () => {
    const { t } = timeline();
    t.apply(events(prompt('slow story', 'u1'), interruptedText('Once upon'), failed()));
    t.settle(false);
    expect(shown(t)).toEqual(['user:slow story', 'text:Once upon (interrupted)', 'stopped']);
  });
});

describe('queued messages (BT-09)', () => {
  it('keeps the turn open while messages wait for turns of their own', () => {
    const { t } = timeline();
    t.apply(events(prompt('first', 'u1'), prompt('second', 'u2', true)));
    expect(t.queued.map((q) => q.text)).toEqual(['second']);
    t.apply(events(completed(1)));
    expect(t.turnOpen).toBe(true);
    expect(t.queued).toEqual([]);
    expect(shown(t)).toEqual(['user:first', 'turn', 'user:second']);
    t.apply(events(completed(0)));
    expect(t.turnOpen).toBe(false);
  });

  it('marks the messages Stop cancelled', () => {
    const { t } = timeline();
    t.apply(events(prompt('first', 'u1'), prompt('never mind', 'u2', true)));
    t.apply(events(ev('messagesCancelled', { itemIds: ['u2'] }), failed()));
    const cancelled = t.items.find((i) => i instanceof UserItem && i.text === 'never mind') as UserItem;
    expect(cancelled.cancelled).toBe(true);
    expect((t.items[0] as UserItem).cancelled).toBe(false);
  });
});
