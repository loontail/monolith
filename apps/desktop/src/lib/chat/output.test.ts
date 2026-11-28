// The live line's count of what the model wrote in the running turn, on the real conversations b1
// (thinking shown, a call per response) and b4 (summarized thinking: its text in one burst at the
// block's end), from the events the adapter's mapper gives for them
// (crates/monolith-adapter-claude/tests/usage_events.rs writes them): the CLI's estimate while a
// block thinks, the streamed text and input by their characters, and each response's exact output
// once it ends, which add up to the turn's.

import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from './events';
import { TurnOutput } from './output.svelte';
import { ChatTimeline } from './timeline.svelte';
import b1 from '../../../../../fixtures/claude/2.1.331/events/b1-main.live.json';
import b4 from '../../../../../fixtures/claude/2.1.331/events/b4-fork.live.json';

type Row = Pick<SessionEvent, 'kind' | 'ts' | 'payload' | 'itemId'>;

let seq = 0;
const raw = (row: Row): SessionEvent => ({
  ...row,
  seq: ++seq,
  sessionId: 's1',
  turnId: null,
  source: 'stream',
  raw: null,
});

/** Each event of a recording with the count right after it. */
function counts(rows: unknown): { e: ChatEvent; tokens: number }[] {
  const timeline = new ChatTimeline((run) => run());
  const out: { e: ChatEvent; tokens: number }[] = [];
  for (const row of rows as Row[]) {
    const e = chatEvent(raw(row));
    if (!e) continue;
    timeline.apply([e]);
    out.push({ e, tokens: timeline.output.tokens });
  }
  return out;
}

const of = (id: string) => (s: { e: ChatEvent }) => 'messageId' in s.e && s.e.messageId === id;

describe('the count of a running turn (the live line)', () => {
  it('on b1: a call’s input, then the exact output of its response, then the thinking estimate and the text', () => {
    const seen = counts(b1);
    const first = seen.slice(
      0,
      seen.findIndex((s) => s.e.type === 'turnCompleted'),
    );
    // The Read call's input, by its characters, until its response says 87.
    const call = first.find((s) => s.e.type === 'toolStarted');
    expect(call?.tokens).toBeGreaterThan(0);
    expect(call?.tokens).toBeLessThan(87);
    expect(first.find((s) => s.e.type === 'outputProgress')?.tokens).toBe(87);
    // The thinking block: 0, 50, 250 of the CLI's estimate on top.
    expect(first.filter((s) => s.e.type === 'thinkingProgress').map((s) => s.tokens)).toEqual([87, 137, 337]);
    // "beta\nDONE": 9 characters, 2 tokens.
    expect(first.filter((s) => s.e.type === 'textDelta').at(-1)?.tokens).toBe(339);
    // Its response ends: 159, not the estimate.
    expect(first.filter(of('msg_0003')).at(-1)?.tokens).toBe(87 + 159);
  });

  it('is the turn’s own output at every turn end, and nothing once it ended', () => {
    for (const rows of [b1, b4]) {
      const seen = counts(rows);
      let ends = 0;
      seen.forEach((s, i) => {
        if (s.e.type !== 'turnCompleted') return;
        expect(s.tokens).toBe(0);
        if (s.e.usage.output === 0) return;
        expect(seen[i - 1]?.tokens).toBe(s.e.usage.output);
        ends += 1;
      });
      expect(ends).toBeGreaterThan(0);
    }
  });

  it('on b4 (summarized): the estimate steps up while the text comes in one burst, which adds nothing', () => {
    const seen = counts(b4);
    const block = seen.filter(of('msg_0002'));
    const estimates = block.filter((s) => s.e.type === 'thinkingProgress').map((s) => s.tokens);
    expect(estimates[0]).toBe(0);
    expect(estimates.at(-1)).toBe(243);
    // The burst's 226 characters are less than the CLI's estimate of the block.
    const burst = block.filter((s) => s.e.type === 'thinkingDelta');
    expect(burst.length).toBeGreaterThan(0);
    expect(Math.max(...burst.map((s) => s.tokens))).toBeLessThanOrEqual(243);
    // Then the call of the same response, and its exact output.
    expect(block.at(-1)?.tokens).toBe(181);
  });
});

describe('TurnOutput', () => {
  it('estimates the response that streams and takes the exact output when it comes', () => {
    const o = new TurnOutput();
    o.thinking('m1', 0, 0);
    o.thinking('m1', 0, 50);
    o.thinking('m1', null, 300);
    expect(o.tokens).toBe(300);
    o.delta('text', 'm1', 1, 40);
    o.toolInput('t1', 'm1', 0);
    o.toolInput('t1', null, 2_048);
    expect(o.tokens).toBe(300 + 10 + 512);
    o.exact('m1', 640);
    expect(o.tokens).toBe(640);
    // A late estimate of a finished response counts for nothing.
    o.thinking('m1', 0, 900);
    o.delta('text', 'm1', 1, 400);
    o.toolInput('t1', null, 9_000);
    expect(o.tokens).toBe(640);
    // The next response adds to it; a call of no known response counts for nothing.
    o.delta('thinking', 'm2', 0, 80);
    o.toolInput('t9', null, 4_000);
    expect(o.tokens).toBe(660);
    o.reset();
    expect(o.tokens).toBe(0);
  });

  it('starts again with each turn of the timeline', () => {
    const t = new ChatTimeline((run) => run());
    const at = (kind: string, payload: SessionEvent['payload']): ChatEvent | null =>
      chatEvent(
        raw({ kind: { type: 'other', value: kind } as Row['kind'], ts: ++seq, payload, itemId: null }),
      );
    const apply = (...list: (ChatEvent | null)[]) => t.apply(list.filter((e): e is ChatEvent => e !== null));
    apply(at('outputProgress', { messageId: 'm1', outputTokens: 120 }));
    expect(t.output.tokens).toBe(120);
    apply(
      chatEvent(
        raw({
          kind: { type: 'userPrompt' } as Row['kind'],
          ts: ++seq,
          payload: { text: 'go' },
          itemId: 'u1',
        }),
      ),
    );
    expect(t.output.tokens).toBe(0);
    apply(
      at('usageUpdated', { messageId: 'm2', usage: { input: 2, output: 31, cacheRead: 0, cacheWrite: 0 } }),
    );
    expect(t.output.tokens).toBe(31);
  });
});
