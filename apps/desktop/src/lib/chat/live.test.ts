// Wave 1: the indicator after an approval, live counters, queued messages, replays.
import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from './events';
import { ChatTimeline, TextItem, ThinkingItem, ToolItem, TurnItem } from './timeline.svelte';
import { lineState } from '$lib/activity/model';
import { queuedRows, tailRow } from './view';

let seq = 0;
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
    kind: { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
    ...extra,
  };
}

const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);

function manual(): { timeline: ChatTimeline; frame: () => void } {
  const queue: (() => void)[] = [];
  const timeline = new ChatTimeline((run) => queue.push(run));
  return {
    timeline,
    frame: () => {
      for (const run of queue.splice(0)) run();
    },
  };
}

const permission = (id: string): Value => ({
  id,
  sessionId: 's1',
  itemId: null,
  kind: { type: 'permission' },
  title: 'Read',
  payload: { toolName: 'Read', toolInput: { file_path: 'x' } },
  options: [
    { id: 'allow-once', label: 'Allow once', kind: 'allowOnce', scope: null, detail: null, scopes: [] },
  ],
  form: null,
  expiresAt: null,
});

describe('the indicator after an approval (BT-18, bugs-reported 7)', () => {
  it('the activity line says Working while the answered card is the last item', () => {
    const { timeline } = manual();
    timeline.apply(
      events(
        ev('userPrompt', { text: 'read it' }, { itemId: 'u1' }),
        ev('toolCallStarted', { toolUseId: 't1', name: 'Read', kind: 'read', input: { file_path: 'x' } }),
        ev('interactionOpened', { request: permission('c1') }),
        ev('interactionAnswered', { requestId: 'c1', optionId: 'allow-once' }),
        ev('toolCallFinished', { toolUseId: 't1', result: { text: 'ok' } }),
      ),
    );
    expect(timeline.items.at(-1)?.kind).toBe('card');
    // W3-01a: the line above the composer shows it, whatever the last row is (ux-audit P0-1).
    const line = (cards: { requestId: string; tool: string }[]) =>
      lineState({
        working: true,
        cards,
        items: timeline.items,
        turnStartedAt: timeline.turnStartedAt,
        turnOutput: timeline.turnOutput,
        retrying: null,
        queued: 0,
      });
    expect(line([])).toMatchObject({ kind: 'working', since: timeline.turnStartedAt });
    // While a card is open the line says "Waiting for you" with its tool.
    expect(line([{ requestId: 'c2', tool: 'Bash' }])).toMatchObject({ kind: 'waiting', tool: 'Bash' });
    // The list has no Working row.
    const facts = { running: true, refused: false, turnOpen: timeline.turnOpen, empty: false };
    expect(tailRow({ ...facts, state: 'working', last: timeline.items.at(-1) })).toBeNull();
    expect(tailRow({ ...facts, state: 'needsYou', last: timeline.items.at(-1) })).toBeNull();
  });
});

describe('live thinking and output counters', () => {
  it('opens a live thinking row at its start, counts its tokens, keeps them after', () => {
    const { timeline } = manual();
    const progress = (extra: Record<string, Value>, ts: number) =>
      ev('agentThinkingProgress', { messageId: 'm1', blockIndex: 0, ...extra }, { seq: 0, ts });
    timeline.apply(events(ev('userPrompt', { text: 'why?' }, { ts: 1000 })));
    timeline.apply(events(progress({ estimatedTokens: 0, started: true }, 2000)));
    const item = timeline.get('th:m1:0') as ThinkingItem;
    expect(item).toBeInstanceOf(ThinkingItem);
    expect(item.streaming).toBe(true);
    expect(item.startedAt).toBe(2000);
    timeline.apply(events(progress({ estimatedTokens: 1200 }, 9000)));
    expect(item.tokens).toBe(1200);
    // The final block (text omitted, as Opus 5.5 sends it) ends it; the tokens stay.
    timeline.apply(
      events(
        ev('agentThinking', { messageId: 'm1', blockIndex: 0, text: '', redacted: false }, { ts: 14_000 }),
      ),
    );
    expect(item.streaming).toBe(false);
    expect((item.endedAt ?? 0) - item.startedAt).toBe(12_000);
    expect(item.tokens).toBe(1200);
    // A frame without a block id updates an open block only.
    timeline.apply(events(ev('agentThinkingProgress', { estimatedTokens: 5 }, { seq: 0 })));
    expect(item.tokens).toBe(1200);
  });

  it('counts the turn output across its API calls and starts the timer at the prompt', () => {
    const { timeline } = manual();
    timeline.apply(events(ev('userPrompt', { text: 'go' }, { ts: 5000 })));
    expect(timeline.turnStartedAt).toBe(5000);
    const out = (messageId: string, outputTokens: number) =>
      ev('outputProgress', { messageId, outputTokens }, { seq: 0 });
    timeline.apply(events(out('a', 100), out('a', 400), out('b', 250)));
    expect(timeline.turnOutput).toBe(650);
    timeline.apply(
      events(
        ev('turnCompleted', {
          durationMs: 1,
          usage: { input: 1, output: 650, cacheRead: 0, cacheWrite: 0, thinking: 300 },
        }),
      ),
    );
    expect(timeline.turnStartedAt).toBeNull();
    const footer = timeline.items.at(-1) as TurnItem;
    expect(footer.usage.thinking).toBe(300);
    // The next turn counts from zero.
    timeline.apply(events(ev('userPrompt', { text: 'again' })));
    expect(timeline.turnOutput).toBe(0);
  });

  it('times thinking without deltas from the last visible step (CU-09)', () => {
    const { timeline } = manual();
    timeline.apply(
      events(
        ev('userPrompt', { text: 'read it' }, { ts: 1000 }),
        ev('toolCallStarted', { toolUseId: 't9', name: 'Read', kind: 'read', input: {} }, { ts: 77_800 }),
        ev('interactionOpened', { request: permission('c2') }, { ts: 78_000 }),
        ev('interactionAnswered', { requestId: 'c2', optionId: 'allow-once' }, { ts: 83_300 }),
        ev('toolCallFinished', { toolUseId: 't9', result: { text: 'ok' } }, { ts: 83_400 }),
        // The real chat: usageUpdated and agentThinking share a time 8.4 s later.
        ev('usageUpdated', { contextTokens: 10 }, { ts: 91_800 }),
        ev('agentThinking', { messageId: 'm9', blockIndex: 0, text: '', redacted: false }, { ts: 91_800 }),
      ),
    );
    const item = timeline.get('th:m9:0') as ThinkingItem;
    expect((item.endedAt ?? 0) - item.startedAt).toBe(8400);
  });
});

describe('a message sent while text streams (CU-06)', () => {
  it('waits after the conversation; the streaming block goes on; it joins at the turn end', () => {
    const { timeline, frame } = manual();
    timeline.apply(events(ev('userPrompt', { text: 'first' }, { itemId: 'u1' })));
    timeline.apply(
      events(ev('agentTextDelta', { messageId: 'm1', blockIndex: 0, delta: 'Hello ' }, { seq: 0 })),
    );
    frame();
    const local = timeline.addLocal('second', [], Date.now(), true);
    timeline.apply(events(ev('userPrompt', { text: 'second', queued: true }, { itemId: 'u2' })));
    timeline.apply(
      events(ev('agentTextDelta', { messageId: 'm1', blockIndex: 0, delta: 'world' }, { seq: 0 })),
    );
    frame();
    const text = timeline.get('t:m1:0') as TextItem;
    expect(text.text).toBe('Hello world');
    expect(text.streaming).toBe(true);
    expect(timeline.items.map((i) => i.kind)).toEqual(['user', 'text']);
    expect(timeline.queued).toEqual([local]);
    expect(local.pending).toBe(false);
    expect(queuedRows(timeline.queued, true)).toMatchObject([
      { kind: 'queued', first: true, space: 'block' },
    ]);
    timeline.apply(
      events(
        ev('agentText', { messageId: 'm1', blockIndex: 0, text: 'Hello world' }),
        ev('turnCompleted', { durationMs: 1, usage: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } }),
      ),
    );
    const footer = timeline.items.find((i) => i.kind === 'turn') as TurnItem;
    expect(footer.answer).toBe('Hello world');
    expect(timeline.items.map((i) => i.kind)).toEqual(['user', 'text', 'turn', 'user']);
    expect(timeline.queued).toEqual([]);
    expect(timeline.turnOpen).toBe(false);
  });

  it('starts a turn when the runtime says the message was not queued', () => {
    const { timeline } = manual();
    timeline.apply(events(ev('userPrompt', { text: 'first' })));
    timeline.addLocal('second', [], Date.now(), true);
    timeline.apply(events(ev('userPrompt', { text: 'second', queued: false }, { itemId: 'u2' })));
    expect(timeline.queued).toEqual([]);
    expect(timeline.items.map((i) => i.kind)).toEqual(['user', 'user']);
  });
});

describe('the end of a replay (CU-04)', () => {
  it('settles a dead run: no streaming, no running tool, no open turn', () => {
    const { timeline } = manual();
    timeline.apply(
      events(
        ev('userPrompt', { text: 'go' }),
        ev('toolCallStarted', { toolUseId: 't1', name: 'Bash', kind: 'bash', input: { command: 'x' } }),
      ),
    );
    expect(timeline.turnOpen).toBe(true);
    timeline.apply(events(ev('replayDone', { lastSeq: 2, running: false }, { seq: 0 })));
    expect((timeline.get('t1') as ToolItem).phase).toBe('failed');
    expect(timeline.turnOpen).toBe(false);
    // A running chat keeps its turn.
    const other = manual().timeline;
    other.apply(events(ev('userPrompt', { text: 'go' }), ev('replayDone', { running: true }, { seq: 0 })));
    expect(other.turnOpen).toBe(true);
  });
});
