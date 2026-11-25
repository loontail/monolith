// AI-1: tokens counted once (docs/design/redesign/agents-inbox.md 2.0). The real conversations
// b1 (with /clear), b2 (b1 resumed) and b3 (a background agent) go through the event parsers and
// the timeline, from the events the adapter's mapper gives for them
// (crates/monolith-adapter-claude/tests/usage_events.rs writes them); at every turn end the
// chat's tokens are the CLI's own `modelUsage`.

import { describe, expect, it } from 'vitest';
import { chatEvent, type ChatEvent } from '$lib/chat/events';
import { modelName } from '$lib/chat/models';
import { ChatTimeline, SubagentItem } from '$lib/chat/timeline.svelte';
import type { SessionEvent } from '$lib/runtime/types';
import { ChatTokens } from './chatTokens.svelte';
import { agentResponse, agentTokens, contextOf, countOnce, kTokens, kTokens1, type Usage } from './tokens';
import b1 from '../../../../../fixtures/claude/2.1.331/events/b1-main.json';
import b2 from '../../../../../fixtures/claude/2.1.331/events/b2-resume.json';
import b3 from '../../../../../fixtures/claude/2.1.331/events/b3-background.json';

type Row = Pick<SessionEvent, 'kind' | 'ts' | 'payload'>;
const recorded = (rows: unknown): Row[] => rows as Row[];

let seq = 0;
const raw = (row: Row): SessionEvent => ({
  ...row,
  seq: ++seq,
  sessionId: 's1',
  turnId: null,
  itemId: null,
  source: 'stream',
  raw: null,
});
const events = (rows: readonly Row[]): ChatEvent[] =>
  rows.map((r) => chatEvent(raw(r))).filter((e): e is ChatEvent => e !== null);
const other = (value: string, payload: Row['payload'], ts = 0): Row => ({
  kind: { type: 'other', value } as Row['kind'],
  ts,
  payload,
});
const started = (): Row => other('processStarted', { pid: 1, resumed: true });

const usage = (input: number, cacheWrite: number, output: number, cacheRead = 0): Usage => ({
  input,
  output,
  cacheRead,
  cacheWrite,
});
const row = (model: string, u: Usage) => ({ model, ...u });

/** What a timeline's tokens are after each turn end of `rows`, with the CLI's own sum. */
function turns(timeline: ChatTimeline, rows: readonly Row[]): { counted: number; reported: number | null }[] {
  const out: { counted: number; reported: number | null }[] = [];
  for (const e of events(rows)) {
    timeline.apply([e]);
    if (e.type !== 'turnCompleted' && e.type !== 'turnFailed') continue;
    out.push({
      counted: timeline.tokens.total,
      reported: e.modelUsage ? e.modelUsage.reduce((n, m) => n + countOnce(m), 0) : null,
    });
  }
  return out;
}

describe('counting and writing tokens', () => {
  it('counts a token once and knows what a request held', () => {
    const u = usage(2, 20_590, 7, 900);
    expect(countOnce(u)).toBe(20_599);
    expect(contextOf(u)).toBe(21_492);
  });

  it('writes a count in a list', () => {
    expect([null, undefined, 0, -3, Number.NaN].map(kTokens)).toEqual(['', '', '', '', '']);
    expect([1, 499, 500, 1499, 1500, 9_600, 48_100, 999_499].map(kTokens)).toEqual([
      '<1k',
      '<1k',
      '1k',
      '1k',
      '2k',
      '10k',
      '48k',
      '999k',
    ]);
    expect([999_500, 1_000_000, 1_240_000, 12_340_000].map(kTokens)).toEqual(['1M', '1M', '1.2M', '12.3M']);
  });

  it('writes a count in a detail', () => {
    expect([null, undefined, -1].map(kTokens1)).toEqual(['', '', '']);
    expect([0, 640, 999, 1000, 1049, 48_000, 48_040, 48_100, 125_000].map(kTokens1)).toEqual([
      '0',
      '640',
      '999',
      '1k',
      '1k',
      '48k',
      '48k',
      '48.1k',
      '125k',
    ]);
    expect([999_949, 999_950, 1_000_000, 1_240_000, 1_245_000].map(kTokens1)).toEqual([
      '999.9k',
      '1M',
      '1M',
      '1.24M',
      '1.25M',
    ]);
  });
});

describe('an agent (agentUsage)', () => {
  it('shows its last context and its output so far; a response reported again replaces itself', () => {
    let a = agentResponse(undefined, 'm1', 'claude-haiku-5-5', usage(2, 20_590, 7));
    expect(a).toEqual({
      model: 'claude-haiku-5-5',
      context: 20_592,
      output: 7,
      last: { messageId: 'm1', output: 7 },
    });
    a = agentResponse(a, 'm1', null, usage(2, 20_590, 31));
    expect([a.context, a.output, a.model]).toEqual([20_592, 31, 'claude-haiku-5-5']);
    a = agentResponse(a, 'm2', 'claude-sonnet-5-5', usage(2, 400, 9, 20_592));
    expect([a.context, a.output, a.model]).toEqual([20_994, 40, 'claude-sonnet-5-5']);
  });

  it('while it runs: the larger of the CLI’s progress and its responses', () => {
    const a = agentResponse(undefined, 'm1', null, usage(2, 20_590, 7));
    const running = (progress: number | null, known = true) =>
      agentTokens({ progress, usage: known ? a : undefined });
    expect([running(null), running(9_000), running(30_000)]).toEqual([20_599, 20_599, 30_000]);
    expect([running(null, false), running(0, false), running(700, false)]).toEqual([null, null, 700]);
  });

  it('ended: the CLI’s final count, else its call’s, else the larger of its progress and responses', () => {
    const a = agentResponse(undefined, 'm1', null, usage(2, 20_590, 7));
    const ended = (final: number | null, total: number | null, progress: number | null, known = true) =>
      agentTokens({ final, total, progress, usage: known ? a : null });
    // The first that exists, also when it is less.
    expect([ended(20_100, 1, 30_000), ended(null, 20_700, 30_000)]).toEqual([20_100, 20_700]);
    expect([ended(0, 0, 20_606), ended(null, null, 9_000), ended(null, null, null)]).toEqual([
      20_606, 20_599, 20_599,
    ]);
    expect([ended(null, null, 700, false), ended(null, null, null, false)]).toEqual([700, null]);
  });
});

describe("a chat's tokens on the real conversations", () => {
  it('b1: the totals at every turn end, an interrupted one included; /clear starts over', () => {
    const timeline = new ChatTimeline((run) => run());
    expect(turns(timeline, [started(), ...recorded(b1)])).toEqual([
      { counted: 14_192, reported: 14_192 },
      { counted: 17_442, reported: 17_442 },
      { counted: 18_263, reported: 18_263 },
      { counted: 0, reported: null },
      { counted: 40_069, reported: 40_069 },
    ]);
    // Plan mode on Haiku plans with Sonnet (V1 F9): a row per model, most first.
    expect(timeline.tokens.models.map((m) => [modelName(m.model), m.tokens])).toEqual([
      ['Haiku 5.5', 21_191],
      ['Sonnet 5.5', 18_878],
    ]);
    expect(timeline.tokens.models[1]?.usage).toEqual(usage(8, 18_321, 549, 91_650));
  });

  it('b2: a resumed process goes on from the totals; its first turn counts as it runs', () => {
    const timeline = new ChatTimeline((run) => run());
    turns(timeline, [started(), ...recorded(b1)]);
    timeline.apply(events([started()]));
    expect(timeline.tokens.total).toBe(40_069);
    const rows = recorded(b2);
    const first = rows.findIndex((r) => r.kind.type === 'turnCompleted');
    // Every response of the turn is in before its result.
    timeline.apply(events(rows.slice(0, first)));
    expect(timeline.tokens.total).toBe(48_161);
    expect(turns(timeline, rows.slice(first))).toEqual([
      { counted: 48_161, reported: 48_161 },
      { counted: 53_346, reported: 53_346 },
    ]);
    expect(timeline.tokens.models.map((m) => [modelName(m.model), m.tokens])).toEqual([
      ['Haiku 5.5', 34_468],
      ['Sonnet 5.5', 18_878],
    ]);
  });

  it('b3: the agent counts while it works, and only once when the totals have it', () => {
    const timeline = new ChatTimeline((run) => run());
    const rows = recorded(b3);
    const at = rows.findIndex((r) => r.kind.type === 'other' && r.kind.value === 'agentUsage');
    timeline.apply(events([started(), ...rows.slice(0, at)]));
    expect(timeline.tokens.total).toBe(11_385);
    timeline.apply(events(rows.slice(at, at + 1)));
    expect(timeline.tokens.total).toBe(11_385 + 20_599);
    expect(turns(timeline, rows.slice(at + 1))).toEqual([
      { counted: 35_484, reported: 35_484 },
      { counted: 38_945, reported: 38_945 },
      { counted: 39_391, reported: 39_391 },
    ]);
    // The agent itself: its launch said its model, and its task its tokens.
    const agent = timeline.get('toolu_0003') as SubagentItem;
    expect(agent).toBeInstanceOf(SubagentItem);
    expect(modelName((agent.launch?.resolvedModel as string | undefined) ?? null)).toBe('Haiku 5.5');
    expect(agent.result).toBeNull();
    expect(agent.summary).toBe('SUBDONE');
  });
});

describe("a chat's tokens between the turns", () => {
  it('adds each response once, by its message id, and follows its last figures', () => {
    const t = new ChatTokens();
    t.main('m1', 'claude-opus-5-5', usage(2, 100, 8));
    t.main('m1', 'claude-opus-5-5', usage(2, 100, 30));
    t.agent('call', 'm1', 'claude-haiku-5-5', usage(2, 500, 8));
    // A message that made no API call, and one whose model is not named.
    t.main('m2', '<synthetic>', usage(0, 0, 0));
    t.main('m3', null, usage(1, 0, 4));
    expect(t.total).toBe(132 + 510 + 5);
    expect(t.models.map((m) => [m.model, m.tokens])).toEqual([
      ['claude-haiku-5-5', 510],
      ['claude-opus-5-5', 137],
    ]);
    // The next totals replace all of it.
    t.turnCompleted([row('claude-opus-5-5', usage(3, 100, 40)), row('claude-haiku-5-5', usage(2, 500, 9))]);
    expect(t.total).toBe(143 + 511);
    t.main('m4', 'claude-opus-5-5', usage(2, 10, 1));
    expect(t.total).toBe(143 + 511 + 13);
    t.turnCompleted([row('claude-opus-5-5', usage(5, 110, 41)), row('claude-haiku-5-5', usage(2, 500, 9))]);
    expect(t.total).toBe(156 + 511);
    // A result without totals changes nothing.
    t.turnCompleted([]);
    expect(t.total).toBe(156 + 511);
  });

  it('a cache read is no new token', () => {
    const t = new ChatTokens();
    t.main('m1', 'm', usage(2, 100, 8, 0));
    t.main('m2', 'm', usage(2, 50, 8, 102));
    expect(t.total).toBe(170);
    expect(t.models[0]?.usage.cacheRead).toBe(102);
  });

  it('one row per model, however its id is written', () => {
    const t = new ChatTokens();
    t.main('m1', 'claude-opus-5-5', usage(2, 100, 8));
    t.turnCompleted([row('claude-opus-5-5[1m]', usage(2, 100, 8))]);
    t.main('m2', 'claude-opus-5-5', usage(2, 0, 8));
    t.agent('c', 'm3', 'claude-haiku-4-5-20251001', usage(2, 0, 8));
    t.agent('c', 'm4', 'claude-haiku-4-5', usage(2, 0, 8));
    expect(t.models.map((m) => [m.model, m.tokens])).toEqual([
      ['claude-opus-5-5', 120],
      ['claude-haiku-4-5-20251001', 20],
    ]);
  });

  it('an agent under way at the end of a turn stays counted until the totals have it', () => {
    const t = new ChatTokens();
    t.main('m1', 'claude-opus-5-5', usage(2, 10_000, 300));
    // Two agents were launched; the first response of one is complete, the other's is not.
    t.agent('a', 'a1', 'claude-haiku-5-5', usage(2, 20_000, 8));
    t.agent('b', 'b1', 'claude-haiku-5-5', usage(2, 15_000, 8));
    t.main('m2', 'claude-opus-5-5', usage(2, 500, 40));
    const main = row('claude-opus-5-5', usage(4, 10_500, 340));
    t.turnCompleted([main, row('claude-haiku-5-5', usage(2, 20_000, 120))]);
    expect(t.total).toBe(10_844 + 20_122 + 15_010);
    // It goes on; reported again its response does not count twice.
    t.agent('b', 'b1', 'claude-haiku-5-5', usage(2, 15_000, 60));
    t.agent('b', 'b2', 'claude-haiku-5-5', usage(2, 700, 8, 15_002));
    expect(t.total).toBe(10_844 + 20_122 + 15_062 + 710);
    // The turn its end starts: the totals have all of it.
    t.main('m3', 'claude-opus-5-5', usage(2, 100, 20));
    t.turnCompleted([
      row('claude-opus-5-5', usage(6, 10_600, 360)),
      row('claude-haiku-5-5', usage(6, 35_700, 400)),
    ]);
    expect(t.total).toBe(10_966 + 36_106);
    // A response the totals have counts no more, whatever is reported of it later.
    t.agent('b', 'b2', 'claude-haiku-5-5', usage(2, 700, 90, 15_002));
    expect(t.total).toBe(10_966 + 36_106);
  });

  it('a response of an agent that was stopped under way is held over one turn only', () => {
    const t = new ChatTokens();
    t.main('m1', 'claude-opus-5-5', usage(2, 10_000, 300));
    t.agent('a', 'a1', 'claude-haiku-5-5', usage(2, 20_000, 8));
    t.turnCompleted([row('claude-opus-5-5', usage(2, 10_000, 300))]);
    expect(t.total).toBe(10_302 + 20_010);
    t.main('m2', 'claude-opus-5-5', usage(2, 100, 20));
    expect(t.total).toBe(10_424 + 20_010);
    t.turnCompleted([row('claude-opus-5-5', usage(4, 10_100, 320))]);
    expect(t.total).toBe(10_424);
  });

  it('calls the totals have and no response showed (a title, a summary) do not keep an agent', () => {
    const t = new ChatTokens();
    t.main('m1', 'claude-opus-5-5', usage(2, 10_000, 300));
    t.agent('a', 'a1', 'claude-haiku-5-5', usage(2, 900, 8));
    t.turnCompleted([
      row('claude-opus-5-5', usage(2, 10_000, 300)),
      row('claude-haiku-5-5', usage(5, 1_500, 160)),
    ]);
    expect(t.total).toBe(10_302 + 1_665);
  });
});

describe("a chat's tokens across processes", () => {
  const opus = (n: number) => row('claude-opus-5-5', usage(0, n, 0));
  const said = (t: ChatTokens, id: string, n: number) => t.main(id, 'claude-opus-5-5', usage(0, n, 0));

  it('a process that did not restore the totals adds to what the chat used before', () => {
    const t = new ChatTokens();
    t.processStarted();
    said(t, 'm1', 40_000);
    t.turnCompleted([opus(40_000)]);
    // This one's CLI starts from nothing.
    t.processStarted();
    said(t, 'm2', 3_000);
    expect(t.total).toBe(43_000);
    t.turnCompleted([opus(3_000)]);
    expect(t.total).toBe(43_000);
    said(t, 'm3', 1_000);
    t.turnCompleted([opus(4_000)]);
    expect(t.total).toBe(44_000);
    // The next one restores what that process had.
    t.processStarted();
    said(t, 'm4', 500);
    t.turnCompleted([opus(4_500)]);
    expect(t.total).toBe(44_500);
  });

  it('knows an earlier state too: a process that was ended hard kept none of its own', () => {
    const t = new ChatTokens();
    t.processStarted();
    said(t, 'm1', 20_000);
    t.turnCompleted([opus(20_000)]);
    t.processStarted();
    said(t, 'm2', 9_000);
    t.turnCompleted([opus(29_000)]);
    t.processStarted();
    said(t, 'm3', 1_000);
    t.turnCompleted([opus(21_000)]);
    expect(t.total).toBe(30_000);
  });

  it('agents of the first turn do not pass for restored totals, nor hide them', () => {
    const run = (restored: boolean) => {
      const t = new ChatTokens();
      t.processStarted();
      said(t, 'm1', 50_000);
      t.turnCompleted([opus(50_000)]);
      t.processStarted();
      said(t, 'm2', 2_000);
      t.agent('a', 'a1', 'claude-haiku-5-5', usage(0, 30_000, 0));
      t.turnCompleted([opus((restored ? 50_000 : 0) + 2_000), row('claude-haiku-5-5', usage(0, 30_000, 0))]);
      return t.total;
    };
    expect([run(true), run(false)]).toEqual([82_000, 82_000]);
    // A small chat with big agents: the model says which it was.
    const small = (restored: boolean) => {
      const t = new ChatTokens();
      t.processStarted();
      said(t, 'm1', 15_000);
      t.turnCompleted([opus(15_000)]);
      t.processStarted();
      said(t, 'm2', 2_000);
      t.agent('a', 'a1', 'claude-haiku-5-5', usage(0, 20_000, 0));
      t.agent('b', 'b1', 'claude-haiku-5-5', usage(0, 25_000, 0));
      // The second agent's response is under way at the end of the turn.
      t.turnCompleted([opus((restored ? 15_000 : 0) + 2_000), row('claude-haiku-5-5', usage(0, 20_000, 0))]);
      return t.total;
    };
    expect([small(true), small(false)]).toEqual([62_000, 62_000]);
  });

  it('a turn the last process was cut in stays counted; a first process has nothing before it', () => {
    const t = new ChatTokens();
    t.processStarted();
    said(t, 'm1', 1_000);
    expect(t.total).toBe(1_000);
    t.processStarted();
    said(t, 'm2', 200);
    t.turnCompleted([opus(200)]);
    expect(t.total).toBe(1_200);
    // A branch: the parent's totals are the ones its CLI goes on from.
    const branch = new ChatTokens();
    branch.processStarted();
    said(branch, 'm1', 300);
    branch.turnCompleted([opus(39_691)]);
    expect(branch.total).toBe(39_691);
  });

  it('/clear starts over, also for what earlier processes had', () => {
    const t = new ChatTokens();
    t.processStarted();
    said(t, 'm1', 1_000);
    t.turnCompleted([opus(1_000)]);
    t.reset();
    expect([t.total, t.models]).toEqual([0, []]);
    said(t, 'm2', 70);
    t.turnCompleted([opus(70)]);
    expect(t.total).toBe(70);
    t.processStarted();
    said(t, 'm3', 5);
    t.turnCompleted([opus(75)]);
    expect(t.total).toBe(75);
  });
});
