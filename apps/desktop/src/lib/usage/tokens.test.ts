// Tokens counted once. The real conversations
// b1 (with /clear), b2 (b1 resumed) and b3 (a background agent) go through the event parsers and
// the timeline, from the events the adapter's mapper gives for them
// (crates/monolith-adapter-claude/tests/usage_events.rs writes them); at every turn end the
// chat's tokens are the CLI's own `modelUsage`.

import { describe, expect, it } from 'vitest';
import { chatEvent, type ChatEvent } from '$lib/chat/events';
import { modelName } from '$lib/chat/models';
import { ChatTimeline, SubagentItem } from '$lib/chat/timeline.svelte';
import type { SessionEvent } from '$lib/runtime/types';
import { ChatTokens, type Ended } from './chatTokens.svelte';
import { agentResponse, agentTokens, contextOf, countOnce, kTokens, shortTokens, type Usage } from './tokens';
import { fixtureJson } from '$lib/dev/fixtures';

// The newest fixtures folder's ($lib/dev/fixtures).
const b1: unknown = fixtureJson('events/b1-main.json');
const b2: unknown = fixtureJson('events/b2-resume.json');
const b3: unknown = fixtureJson('events/b3-background.json');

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

  it('writes a count short: as it is under a thousand, one decimal under ten of a unit, none above', () => {
    expect([null, undefined, -1, Number.NaN, Number.POSITIVE_INFINITY].map(shortTokens)).toEqual([
      '',
      '',
      '',
      '',
      '',
    ]);
    expect([0, 1, 419, 999, 999.4].map(shortTokens)).toEqual(['0', '1', '419', '999', '999']);
    expect([999.5, 1000, 1049, 1050, 3400, 3449, 9_949].map(shortTokens)).toEqual([
      '1k',
      '1k',
      '1k',
      '1.1k',
      '3.4k',
      '3.4k',
      '9.9k',
    ]);
    // Ten of a unit and more: no decimal.
    expect([9_950, 10_400, 186_876, 215_699, 999_499].map(shortTokens)).toEqual([
      '10k',
      '10k',
      '187k',
      '216k',
      '999k',
    ]);
    expect([999_500, 1_000_000, 1_240_000, 9_949_999, 9_950_000, 12_340_000].map(shortTokens)).toEqual([
      '1m',
      '1m',
      '1.2m',
      '9.9m',
      '10m',
      '12m',
    ]);
  });

  it('writes a count in a list the same way, nothing for none', () => {
    expect([null, undefined, 0, -3, Number.NaN].map(kTokens)).toEqual(['', '', '', '', '']);
    expect([640, 3_400, 48_100, 1_240_000].map(kTokens)).toEqual(['640', '3.4k', '48k', '1.2m']);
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
    // Plan mode on Haiku plans with Sonnet: a row per model, most first.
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

  it('counts a response with its message id and its usage only; the context follows any', () => {
    const timeline = new ChatTimeline((run) => run());
    const seen = (payload: Row['payload']) => {
      timeline.apply(events([other('usageUpdated', payload)]));
      return [timeline.tokens.total, timeline.usage.contextTokens];
    };
    expect(seen({ usage: { ...usage(2, 100, 8) }, contextTokens: 110, model: 'm' })).toEqual([0, 110]);
    expect(seen({ messageId: 'm1', contextTokens: 120, model: 'm' })).toEqual([0, 120]);
    expect(seen({ messageId: 'm1', usage: { ...usage(2, 100, 8) }, contextTokens: 130, model: 'm' })).toEqual(
      [110, 130],
    );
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

  it('it stays counted while its agent works, over several turns, and goes with a stopped one', () => {
    const t = new ChatTokens();
    let working = true;
    const end: Ended = {
      agent: (call, agent) => (call === 'a' && agent === 'a-1' && working ? 'works' : 'cut'),
    };
    t.main('m1', 'claude-opus-5-5', usage(2, 10_000, 300));
    t.agent('a', 'a1', 'claude-haiku-5-5', usage(2, 20_000, 8), 'a-1');
    t.turnCompleted([row('claude-opus-5-5', usage(2, 10_000, 300))], end);
    expect(t.total).toBe(10_302 + 20_010);
    t.main('m2', 'claude-opus-5-5', usage(2, 100, 20));
    t.turnCompleted([row('claude-opus-5-5', usage(4, 10_100, 320))], end);
    expect(t.total).toBe(10_424 + 20_010);
    // Stopped under way: no totals will have it.
    working = false;
    t.main('m3', 'claude-opus-5-5', usage(2, 10, 5));
    expect(t.total).toBe(10_441 + 20_010);
    t.turnCompleted([row('claude-opus-5-5', usage(6, 10_110, 325))], end);
    expect(t.total).toBe(10_441);
  });

  it('only the newest response of an agent that works can be under way', () => {
    const haiku = (n: number) => row('claude-haiku-5-5', usage(0, n, 0));
    const start = () => {
      const t = new ChatTokens();
      t.main('m1', 'claude-opus-5-5', usage(0, 1_000, 0));
      t.agent('a', 'a1', 'claude-haiku-5-5', usage(0, 30_000, 0), 'id-a');
      t.agent('b', 'b1', 'claude-haiku-5-5', usage(0, 24_000, 0), 'id-b');
      // "a" was resumed by another call: the same agent.
      t.agent('a-again', 'a2', 'claude-haiku-5-5', usage(0, 4_000, 0), 'id-a');
      return t;
    };
    const main = row('claude-opus-5-5', usage(0, 1_000, 0));
    // The older response of "a" is complete; of the two newest "b"'s is missing, or "a"'s, or both.
    for (const missing of [0, 4_000, 24_000, 28_000]) {
      const t = start();
      t.turnCompleted([main, haiku(58_000 - missing)]);
      expect(t.total, `${missing}`).toBe(59_000);
      // The totals get it: each once.
      t.turnCompleted([main, haiku(58_000)]);
      expect(t.total, `${missing}`).toBe(59_000);
    }
    // "b" was stopped under way: the totals have all they will ever have of it.
    const t = start();
    t.turnCompleted([main, haiku(34_000)], { agent: (_, id) => (id === 'id-a' ? 'works' : 'cut') });
    expect(t.total).toBe(35_000);
    // It answered: whatever is missing is not its.
    const done = start();
    done.turnCompleted([main, haiku(54_000)], { agent: (_, id) => (id === 'id-a' ? 'works' : 'done') });
    expect(done.total).toBe(59_000);
    // Of two as large, the newest is the one under way; a call of another model hides neither.
    const same = new ChatTokens();
    same.agent('a', 'a1', 'claude-haiku-5-5', usage(0, 9_000, 0));
    same.agent('b', 'b1', 'claude-haiku-5-5', usage(0, 9_000, 0));
    same.turnCompleted([haiku(9_000), row('claude-opus-5-5', usage(0, 9_000, 0))]);
    expect(same.total).toBe(27_000);
    same.agent('b', 'b1', 'claude-haiku-5-5', usage(0, 9_000, 500));
    expect(same.total).toBe(27_500);
    same.agent('a', 'a1', 'claude-haiku-5-5', usage(0, 9_000, 700));
    expect(same.total).toBe(27_500);
  });

  it('many agents at once: the newest responses are the ones that may be under way', () => {
    const t = new ChatTokens();
    for (let n = 1; n <= 40; n++) t.agent(`c${n}`, `r${n}`, 'claude-haiku-5-5', usage(0, 1_000 + n, 0));
    const all = t.total;
    const missing = 1_040 + 1_033;
    t.turnCompleted([row('claude-haiku-5-5', usage(0, all - missing, 0))]);
    expect(t.total).toBe(all);
    t.turnCompleted([row('claude-haiku-5-5', usage(0, all, 0))]);
    expect(t.total).toBe(all);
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
  const HAIKU = 'claude-haiku-5-5';
  const worked = (t: ChatTokens, call: string, id: string, n: number, model = 'claude-opus-5-5') =>
    t.agent(call, id, model, usage(0, n, 0));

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

  it('what came after the last result stays counted when a later process has only that result', () => {
    const t = new ChatTokens();
    t.processStarted();
    said(t, 'm1', 100_000);
    t.turnCompleted([opus(100_000)]);
    // Five agents work while the chat is idle; then their process is ended hard.
    for (const n of [1, 2, 3, 4, 5]) worked(t, `a${n}`, 'r1', 19_000, HAIKU);
    expect(t.total).toBe(195_000);
    t.processStarted();
    said(t, 'm2', 1_000);
    t.turnCompleted([opus(101_000)]);
    expect(t.total).toBe(196_000);
    expect(t.models.map((m) => [m.model, m.tokens])).toEqual([
      ['claude-opus-5-5', 101_000],
      [HAIKU, 95_000],
    ]);
    said(t, 'm3', 500);
    t.turnCompleted([opus(101_500)]);
    expect(t.total).toBe(196_500);
    // A process that kept all of it goes on from there.
    t.processStarted();
    said(t, 'm4', 200);
    t.turnCompleted([opus(101_700)]);
    expect(t.total).toBe(196_700);
  });

  it('a turn that was cut stays counted when the next process goes on from the result before it', () => {
    const t = new ChatTokens();
    t.processStarted();
    said(t, 'm1', 20_000);
    t.turnCompleted([opus(20_000)]);
    said(t, 'm2', 9_000);
    t.processStarted();
    said(t, 'm3', 1_000);
    t.turnCompleted([opus(21_000)]);
    expect(t.total).toBe(30_000);
    // A process ended before its first result; what it added may be kept too, or not.
    const after = (kept: number) => {
      const c = new ChatTokens();
      c.processStarted();
      said(c, 'm1', 100_000);
      c.turnCompleted([opus(100_000)]);
      worked(c, 'a', 'r1', 95_000, HAIKU);
      c.processStarted();
      said(c, 'm2', 4_000);
      c.processStarted();
      said(c, 'm3', 500);
      c.turnCompleted([opus(kept + 500)]);
      return c.total;
    };
    expect([after(100_000), after(104_000), after(4_000), after(0)]).toEqual(Array(4).fill(199_500));
  });

  it('what the CLI kept only a part of stays counted', () => {
    const run = (kept: number) => {
      const t = new ChatTokens();
      t.processStarted();
      said(t, 'm1', 100_000);
      t.turnCompleted([opus(100_000)]);
      for (const n of [1, 2, 3, 4, 5]) worked(t, `a${n}`, 'r1', 19_000, HAIKU);
      t.processStarted();
      said(t, 'm2', 1_000);
      t.turnCompleted([opus(101_000), row(HAIKU, usage(0, kept * 19_000, 0))]);
      return t.total;
    };
    expect([1, 2, 3, 4, 5].map(run)).toEqual(Array(5).fill(196_000));
    // Its main conversation's, without its agents': fewer tokens than it lost.
    const t = new ChatTokens();
    t.processStarted();
    said(t, 'm1', 100_000);
    worked(t, 'a', 'r1', 60_000);
    worked(t, 'b', 'r1', 95_000, HAIKU);
    t.turnCompleted([opus(160_000), row(HAIKU, usage(0, 95_000, 0))]);
    t.processStarted();
    said(t, 'm2', 1_000);
    t.turnCompleted([opus(101_000)]);
    expect(t.total).toBe(256_000);
  });

  it('a first turn of agents on the chat’s model tells restored totals from their work', () => {
    const first = (reported: number, working: boolean) => {
      const t = new ChatTokens();
      t.processStarted();
      said(t, 'm1', 40_000);
      t.turnCompleted([opus(40_000)]);
      t.processStarted();
      said(t, 'm2', 3_000);
      worked(t, 'a', 'r1', 50_000);
      expect(t.total).toBe(93_000);
      t.turnCompleted([opus(reported)], { agent: () => (working ? 'works' : 'done') });
      return t;
    };
    const next = (t: ChatTokens, reported: number) => {
      said(t, 'm3', 1_000);
      t.turnCompleted([opus(reported)], { agent: () => 'done' });
      return t.total;
    };
    // The CLI started from nothing, and has the agent's response (it ended, or works on).
    for (const working of [false, true]) {
      const t = first(53_000, working);
      expect(t.total).toBe(93_000);
      expect(next(t, 54_000)).toBe(94_000);
    }
    // It restored the totals, and has the response.
    for (const working of [false, true]) {
      const t = first(93_000, working);
      expect(t.total).toBe(93_000);
      expect(next(t, 94_000)).toBe(94_000);
    }
    // It restored them, and the response is under way.
    const t = first(43_000, true);
    expect(t.total).toBe(93_000);
    expect(next(t, 94_000)).toBe(94_000);
    // Calls no response showed (a title) move neither.
    expect(next(first(44_500, true), 95_500)).toBe(95_500);
    expect(next(first(53_900, true), 54_900)).toBe(94_900);
  });

  it('a response that was cut before the totals had it does not hide what the CLI restored', () => {
    const t = new ChatTokens();
    t.processStarted();
    said(t, 'm1', 150_000);
    t.turnCompleted([opus(150_000)]);
    // The cache is cold, and the user stops the first answer: the report may not have it.
    t.processStarted();
    said(t, 'm2', 110_000);
    t.turnCompleted([opus(150_000)], { cut: true });
    expect(t.total).toBe(150_000);
    said(t, 'm3', 2_000);
    t.turnCompleted([opus(152_000)]);
    expect(t.total).toBe(152_000);
    // Or it has.
    const has = new ChatTokens();
    has.processStarted();
    said(has, 'm1', 150_000);
    has.turnCompleted([opus(150_000)]);
    has.processStarted();
    said(has, 'm2', 110_000);
    has.turnCompleted([opus(260_000)], { cut: true });
    expect(has.total).toBe(260_000);
  });

  it('a report before any response is what the CLI went on from', () => {
    const t = new ChatTokens();
    t.processStarted();
    said(t, 'm1', 20_000);
    t.turnCompleted([opus(20_000)]);
    said(t, 'm2', 9_000);
    t.processStarted();
    // A typed command's result, which makes no call; the CLI kept a part of the cut turn.
    t.turnCompleted([opus(21_000)]);
    expect(t.total).toBe(29_000);
    said(t, 'm3', 500);
    t.turnCompleted([opus(21_500)]);
    expect(t.total).toBe(29_500);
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

describe("a chat's tokens and where its agents stand", () => {
  const OPUS = 'claude-opus-5-5';
  const HAIKU = 'claude-haiku-5-5';
  const chat = () => {
    const timeline = new ChatTimeline((run) => run());
    let n = 0;
    const send = (...rows: Row[]) => timeline.apply(events(rows));
    const listed = (...ids: string[]) =>
      other('backgroundTasksChanged', {
        tasks: ids.map((taskId) => ({ taskId, kind: 'agent' })),
        ambient: 0,
      });
    return {
      send,
      listed,
      total: () => timeline.tokens.total,
      said: (tokens: number) =>
        send(other('usageUpdated', { messageId: `m${++n}`, model: OPUS, usage: { ...usage(0, tokens, 0) } })),
      worked: (toolUseId: string, agentId: string | null, tokens: number, model = HAIKU) =>
        send(
          other('agentUsage', {
            toolUseId,
            agentId,
            messageId: `m${++n}`,
            model,
            usage: { ...usage(0, tokens, 0) },
          }),
        ),
      ends: (kind: 'turnCompleted' | 'turnFailed', opus: number, haiku = 0) =>
        send(
          other(kind, {
            modelUsage: [
              { model: OPUS, cacheWriteTokens: opus },
              { model: HAIKU, cacheWriteTokens: haiku },
            ],
          }),
        ),
      /** An Agent call that launches its agent in the background, or (no task) waits for it. */
      calls: (toolUseId: string, taskId: string | null, parentToolUseId: string | null = null) => {
        send(
          other('toolCallStarted', { toolUseId, name: 'Agent', kind: 'task', input: {}, parentToolUseId }),
        );
        if (taskId === null) return;
        send(
          other('taskStarted', { taskId, toolUseId, kind: 'agent', background: true }),
          other('toolCallFinished', { toolUseId, background: { status: 'async_launched', taskId } }),
        );
      },
      over: (taskId: string, status: string) => send(other('taskEnded', { taskId, status, summary: '' })),
    };
  };

  it('a response under way is held while the CLI lists its agent', () => {
    const c = chat();
    c.send(started());
    c.said(10_000);
    c.calls('a', 'id-a');
    c.calls('b', 'id-b');
    c.send(c.listed('id-a', 'id-b'));
    c.worked('a', 'id-a', 20_000);
    c.worked('b', 'id-b', 15_000);
    c.ends('turnCompleted', 10_000, 20_000);
    expect(c.total()).toBe(45_000);
    // Over the next turn too: the response goes on.
    c.said(500);
    c.ends('turnCompleted', 10_500, 20_000);
    expect(c.total()).toBe(45_500);
    // Its answer is in the totals.
    c.over('id-b', 'completed');
    c.send(c.listed('id-a'));
    c.ends('turnCompleted', 10_500, 35_100);
    expect(c.total()).toBe(45_600);
  });

  it('one that a Stop cut goes with the next totals, also when the end of its task is lost', () => {
    for (const end of ['stopped', 'failed', 'lost']) {
      const c = chat();
      c.send(started());
      c.said(10_000);
      c.calls('a', 'id-a');
      c.calls('b', 'id-b');
      c.send(c.listed('id-a', 'id-b'));
      c.worked('a', 'id-a', 20_000);
      c.worked('b', 'id-b', 24_000);
      if (end !== 'lost') c.over('id-b', end);
      c.send(c.listed('id-a'));
      // The totals have what "a" used, and will never have the rest of "b".
      c.ends('turnCompleted', 10_000, 20_000);
      expect(c.total(), end).toBe(30_000);
    }
  });

  it('what an agent that answered used is in the totals: it does not pass for restored ones', () => {
    for (const how of ['background', 'foreground', 'skill']) {
      const c = chat();
      c.send(started());
      c.said(40_000);
      c.ends('turnCompleted', 40_000);
      // This process's CLI starts from nothing.
      c.send(started());
      c.said(3_000);
      if (how === 'skill')
        c.send(other('toolCallStarted', { toolUseId: 'a', name: 'Skill', kind: 'skill', input: {} }));
      else c.calls('a', how === 'background' ? 'id-a' : null);
      c.send(c.listed(...(how === 'background' ? ['id-a'] : [])));
      c.worked('a', how === 'skill' ? null : 'id-a', 40_000, OPUS);
      if (how === 'background') c.over('id-a', 'completed');
      else c.send(other('toolCallFinished', { toolUseId: 'a', result: { text: 'Done' } }));
      c.send(c.listed());
      expect(c.total(), how).toBe(83_000);
      c.ends('turnCompleted', 43_000);
      expect(c.total(), how).toBe(83_000);
      c.said(1_000);
      c.ends('turnCompleted', 44_000);
      expect(c.total(), how).toBe(84_000);
    }
  });

  it('agents inside an agent, a workflow’s and a resumed one are held while they work', () => {
    const held = (prepare: (c: ReturnType<typeof chat>) => void, worked: [string, string | null]) => {
      const c = chat();
      c.send(started());
      c.said(10_000);
      prepare(c);
      c.worked(...worked, 20_000);
      c.ends('turnCompleted', 10_000);
      const now = c.total();
      c.send(c.listed());
      c.ends('turnCompleted', 10_000);
      return [now, c.total()];
    };
    // One that its parent waits for: not a task of its own, its call runs.
    expect(
      held(
        (c) => {
          c.calls('a', 'id-a');
          c.send(c.listed('id-a'));
          c.calls('inner', null, 'a');
          c.send(
            other('toolCallStarted', {
              toolUseId: 'x',
              name: 'Read',
              kind: 'read',
              parentToolUseId: 'inner',
            }),
          );
        },
        ['inner', 'id-inner'],
      )[0],
    ).toBe(30_000);
    // A workflow lists itself, not its agents.
    expect(
      held(
        (c) => {
          c.send(
            other('toolCallStarted', { toolUseId: 'wf', name: 'Workflow', kind: 'workflow', input: {} }),
            other('toolCallFinished', { toolUseId: 'wf', result: { text: 'Launched' } }),
            other('taskStarted', { taskId: 'w1', toolUseId: 'wf', kind: 'workflow', background: true }),
            c.listed('w1'),
          );
        },
        ['wf', 'inner'],
      ),
    ).toEqual([30_000, 10_000]);
    // An agent that another call resumed: its block ended once, its task runs.
    expect(
      held(
        (c) => {
          c.calls('a', 'id-a');
          c.over('id-a', 'completed');
          c.send(
            other('toolCallStarted', { toolUseId: 'msg', name: 'SendMessage', kind: 'other', input: {} }),
            other('taskStarted', { taskId: 'id-a', toolUseId: 'msg', rootToolUseId: 'a', background: true }),
            other('toolCallFinished', { toolUseId: 'msg', result: { text: 'Sent' } }),
            c.listed('id-a'),
          );
        },
        ['msg', 'id-a'],
      ),
    ).toEqual([30_000, 10_000]);
    // An agent whose frames name no id, moved to the background by the user.
    expect(
      held(
        (c) => {
          c.calls('a', null);
          c.send(
            other('subagentBackgrounded', { toolUseId: 'a', taskId: 'id-a', via: 'moved' }),
            c.listed('id-a'),
          );
        },
        ['a', null],
      ),
    ).toEqual([30_000, 10_000]);
  });

  it('a new process lists its own tasks', () => {
    const c = chat();
    c.send(started());
    c.said(10_000);
    c.calls('a', 'id-a');
    c.send(c.listed('id-a'));
    c.worked('a', 'id-a', 20_000);
    c.ends('turnCompleted', 10_000);
    expect(c.total()).toBe(30_000);
    // Ended hard; the next one restores the last result and runs no agent.
    c.send(started());
    c.said(2_000);
    c.ends('turnCompleted', 12_000);
    expect(c.total()).toBe(32_000);
    c.said(1_000);
    c.ends('turnCompleted', 13_000);
    expect(c.total()).toBe(33_000);
  });

  it('a turn the user stopped in its first answer does not hide what the CLI restored', () => {
    const c = chat();
    c.send(started());
    c.said(150_000);
    c.ends('turnCompleted', 150_000);
    c.send(started());
    c.said(110_000);
    expect(c.total()).toBe(260_000);
    c.ends('turnFailed', 150_000);
    expect(c.total()).toBe(150_000);
  });
});
