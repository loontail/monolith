// W2-04 in the timeline: what the CLI tells the chat besides the conversation (notices,
// refusals, the CLI-version notice), an interrupted partial and its mark, a queued message
// that keeps the turn open, and the messages Stop cancelled.

import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import NoteRow from '$lib/components/chat/rows/NoteRow.svelte';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from './events';
import { ChatTimeline, FailedItem, NoticeItem, TextItem, UserItem, chatRows } from './timeline.svelte';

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

/** What the list shows, top to bottom. */
function shown(t: ChatTimeline): string[] {
  return chatRows(t.items).map((r) => {
    if (r.kind === 'group') return 'group';
    const item = r.item;
    if (item instanceof NoticeItem) return `notice:${item.notice}${item.text ? `:${item.text}` : ''}`;
    if (item instanceof TextItem) return `text:${item.text}${item.interrupted ? ' (interrupted)' : ''}`;
    if (item instanceof UserItem) return `user:${item.text}`;
    return item.kind;
  });
}

describe('a refused start (F14)', () => {
  const row = (payload: Parameters<typeof ev>[1]) => {
    const { t } = timeline();
    t.apply(events(ev('turnFailed', payload)));
    const item = t.items.at(-1);
    if (!(item instanceof FailedItem)) throw new Error('no failed row');
    return render(NoteRow, { props: { item } }).body.replace(/<[^>]*>/gu, ' ');
  };

  it('says that Claude Code did not start, and why when the errors say it', () => {
    const missing = row({
      subtype: 'error_during_execution',
      message: 'No conversation found with session ID: x',
      startFailed: true,
      startupFailureReason: 'conversationNotFound',
    });
    expect(missing).toContain('Claude Code did not start.');
    expect(missing).toContain('It does not find this conversation');
    const other = row({ subtype: 'error_during_execution', message: 'Disk full', startFailed: true });
    expect(other).toContain('It refused to start this chat.');
    expect(other).toContain('Disk full');
    // A turn that failed stays one.
    expect(row({ subtype: 'error_during_execution', message: 'boom' })).toContain('The turn stopped.');
  });
});

describe('notices (P12, P13, the CLI-version notice)', () => {
  it('shows a notification with its text, once per key and text', () => {
    const { t } = timeline();
    const note = (message: string) =>
      ev('notification', { message, level: 'notice', source: 'notification', key: 'k1' });
    t.apply(events(note('Background indexing finished'), note('Background indexing finished'), note('Done')));
    t.apply(events(ev('notification', { message: '  ', source: 'notification' })));
    expect(shown(t)).toEqual([
      'notice:notification:Background indexing finished',
      'notice:notification:Done',
    ]);
  });

  it('shows the CLI-version notice and a refusal fallback', () => {
    const { t } = timeline();
    t.apply(
      events(
        ev('notification', {
          message: 'Claude Code updated to 2.1.400; Monolith was verified with 2.1.330',
          level: 'notice',
          source: 'monolith',
          code: 'cliVersionChanged',
        }),
        ev('modelRefusal', {
          fallback: true,
          originalModel: 'claude-opus-5-5',
          fallbackModel: 'claude-sonnet-5-5',
          message: 'claude-opus-5-5 declined this request; claude-sonnet-5-5 answers it instead.',
        }),
      ),
    );
    expect(shown(t)).toEqual([
      'notice:notification:Claude Code updated to 2.1.400; Monolith was verified with 2.1.330',
      'notice:refusal:claude-opus-5-5 declined this request; claude-sonnet-5-5 answers it instead.',
    ]);
    const [version, refusal] = t.items as NoticeItem[];
    expect(version?.level).toBe('notice');
    expect(refusal?.level).toBe('notice');
  });
});

describe('an interrupted partial (STATUS "partial text lost after a reload")', () => {
  it('is the block’s final text, marked, with Interrupted after it', () => {
    const { t, frame } = timeline();
    t.apply(events(prompt('slow story', 'u1'), delta('Fake reply'), delta(' to')));
    frame();
    t.apply(events(ev('interruptSent'), interruptedText('Fake reply to'), failed()));
    expect(shown(t)).toEqual(['user:slow story', 'text:Fake reply to (interrupted)', 'notice:interrupted']);
    expect(t.turnOpen).toBe(false);
  });

  it('keeps that order when the block arrives after the mark (its deltas never reached the view)', () => {
    const { t } = timeline();
    t.apply(events(prompt('slow story', 'u1'), failed(), interruptedText('Fake reply to')));
    expect(shown(t)).toEqual(['user:slow story', 'text:Fake reply to (interrupted)', 'notice:interrupted']);
  });

  it('survives a reload: the stored events alone rebuild it', () => {
    const { t } = timeline();
    t.apply(events(prompt('slow story', 'u1'), interruptedText('Once upon'), failed()));
    t.settle(false);
    expect(shown(t)).toEqual(['user:slow story', 'text:Once upon (interrupted)', 'notice:interrupted']);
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
