// AI-1: what a report of the CLI has. Random conversations against a CLI that keeps its totals in
// each way that may be (what it keeps after a hard end is not recorded): agents whose responses
// are under way when turns and processes end, stopped agents, cut turns. The chat's tokens are
// exactly what the CLI's processes counted, what was under way included.

import { describe, expect, it } from 'vitest';
import { ChatTokens, type AgentStand } from './chatTokens.svelte';
import type { Usage } from './tokens';
import { explain, minus, NOTHING, restored, sum, together, within, type Open, type Totals } from './totals';

const OPUS = 'claude-opus-5-5';
const HAIKU = 'claude-haiku-5-5';
const usage = (cacheWrite: number, output = 0): Usage => ({ input: 0, output, cacheRead: 0, cacheWrite });
const totals = (rows: Record<string, number>): Totals =>
  new Map(Object.entries(rows).map(([model, n]) => [model, usage(n)]));
const open = (key: string, n: number, model = OPUS): Open => ({
  key,
  call: key,
  agent: '',
  model,
  usage: usage(n),
  works: true,
});

describe('the parts of a report', () => {
  it('adds, takes away and bounds count by count', () => {
    const a: Totals = new Map([[OPUS, usage(900, 40)]]);
    const b: Totals = new Map([
      [OPUS, usage(1_000, 10)],
      [HAIKU, usage(5)],
    ]);
    expect(together([a, b], [{ call: '', agent: '', model: HAIKU, usage: usage(1) }])).toEqual(
      new Map([
        [OPUS, usage(1_900, 50)],
        [HAIKU, usage(6)],
      ]),
    );
    expect(minus(b, a)).toEqual(
      new Map([
        [OPUS, usage(100)],
        [HAIKU, usage(5)],
      ]),
    );
    expect(within(b, a)).toEqual(
      new Map([
        [OPUS, usage(900, 10)],
        [HAIKU, usage(0)],
      ]),
    );
    expect([sum(b), sum(NOTHING)]).toEqual([1_015, 0]);
  });

  it('finds the open responses it has, model by model', () => {
    const list = [open('c', 7_000), open('b', 3_000), open('a', 5_000), open('h', 5_000, HAIKU)];
    const has = (report: Record<string, number>) =>
      explain(totals(report), totals({ [OPUS]: 10_000 }), totals({ [OPUS]: 500 }), list).taken.map(
        (o) => o.key,
      );
    expect(has({ [OPUS]: 10_500 })).toEqual([]);
    expect(has({ [OPUS]: 10_500, [HAIKU]: 5_000 })).toEqual(['h']);
    expect(has({ [OPUS]: 18_500 })).toEqual(['b', 'a']);
    expect(has({ [OPUS]: 25_500, [HAIKU]: 5_000 })).toEqual(['c', 'b', 'a', 'h']);
    // A little more than they say: an agent's output, a call that no response showed.
    expect(has({ [OPUS]: 13_700 })).toEqual(['b']);
    // Less than the state has: none.
    expect(has({ [OPUS]: 9_000 })).toEqual([]);
    // Of two as large, the older.
    const twins = [open('newer', 4_000), open('older', 4_000)];
    expect(explain(totals({ [OPUS]: 4_000 }), NOTHING, NOTHING, twins).taken).toEqual([twins[1]]);
  });

  it('finds the state it goes on from: the likeliest of those that explain it as well', () => {
    const states = [
      { totals: totals({ [OPUS]: 30_000 }), open: [open('cut', 6_000)] },
      { totals: totals({ [OPUS]: 20_000 }), open: [] },
    ];
    const from = (report: number, sure = 1_000) =>
      sum(restored(states, totals({ [OPUS]: report }), totals({ [OPUS]: sure }), []));
    expect([31_000, 37_000, 21_000, 1_000].map((n) => from(n))).toEqual([30_000, 36_000, 20_000, 0]);
    // A part of a state, and more than one.
    expect([from(29_000), from(31_900), from(38_200)]).toEqual([30_000, 30_000, 36_000]);
    expect(sum(restored([], totals({ [OPUS]: 9 }), NOTHING, []))).toBe(0);
  });
});

/** The same numbers on every run. */
function numbers(seed: number) {
  let state = seed;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const int = (from: number, to: number) => Math.floor(from + next() * (to - from + 1));
  return {
    int,
    chance: (p: number) => next() < p,
    pick: <T>(list: readonly T[]) => list[int(0, list.length - 1)] as T,
  };
}

interface Agent {
  call: string;
  model: string;
  stand: AgentStand;
  /** A response that is under way: seen, not counted. */
  underWay: number | null;
}

/** What the next process's CLI goes on from. */
const KEPT = {
  'all it counted': (cli: Cli) => cli.counted,
  'its last result': (cli: Cli) => cli.result,
  nothing: () => new Map<string, number>(),
  'an earlier state': (cli: Cli, pick: (list: readonly Map<string, number>[]) => Map<string, number>) =>
    pick([...cli.earlier, cli.result]),
} as const;

class Cli {
  counted = new Map<string, number>();
  result = new Map<string, number>();
  readonly earlier: Map<string, number>[] = [];

  count(model: string, n: number): void {
    this.counted.set(model, (this.counted.get(model) ?? 0) + n);
  }
  next(from: ReadonlyMap<string, number>): void {
    this.earlier.push(this.counted, this.result);
    this.counted = new Map(from);
    this.result = new Map(from);
  }
}

/** A conversation; the differences between its tokens and what was used, at every turn's end. */
function converse(seed: number, kept: keyof typeof KEPT, models: readonly string[]): number[] {
  const { int, chance, pick } = numbers(seed);
  const tokens = new ChatTokens();
  const cli = new Cli();
  const off: number[] = [];
  let agents: Agent[] = [];
  let ids = 0;
  /** What the CLI's processes counted, and what their ends cut off. */
  let used = 0;
  const count = (model: string, n: number) => {
    cli.count(model, n);
    used += n;
  };
  const complete = (agent: Agent) => {
    if (agent.underWay !== null) count(agent.model, agent.underWay);
    agent.underWay = null;
  };
  const main = () => {
    const n = int(50, 40_000);
    tokens.main(`m${++ids}`, OPUS, usage(n));
    return n;
  };
  /** Agents answer, are stopped, or begin another response. */
  const work = () => {
    for (const agent of agents) {
      if (agent.stand !== 'works' || chance(0.3)) continue;
      complete(agent);
      if (chance(0.15)) agent.stand = 'done';
      else {
        agent.underWay = int(200, 30_000);
        tokens.agent(agent.call, `r${++ids}`, agent.model, usage(agent.underWay), `id-${agent.call}`);
        if (chance(0.08)) agent.stand = 'cut';
      }
    }
  };
  const turn = () => {
    for (let n = int(1, 4); n > 0; n--) {
      count(OPUS, main());
      if (chance(0.4))
        agents.push({ call: `c${++ids}`, model: pick(models), stand: 'works', underWay: null });
      work();
    }
  };
  const turnEnds = () => {
    for (const agent of agents) {
      // A Stop cut it: the CLI counts it, or never does.
      if (agent.stand === 'cut' && chance(0.5)) agent.underWay = null;
      if (agent.stand === 'cut' || chance(0.5)) complete(agent);
    }
    const cut = chance(0.2);
    if (cut) {
      const n = main();
      if (chance(0.5)) count(OPUS, n);
    }
    cli.result = new Map(cli.counted);
    const rows = [...cli.result].map(([model, n]) => ({ model, ...usage(n) }));
    const agent = (call: string) => agents.find((a) => a.call === call)?.stand ?? 'cut';
    tokens.turnCompleted(rows, { agent, cut });
    const underWay = agents.reduce((n, a) => n + (a.underWay ?? 0), 0);
    off.push(tokens.total - used - underWay);
  };
  for (let processes = int(2, 5); processes > 0; processes--) {
    tokens.processStarted({ agent: (call) => agents.find((a) => a.call === call)?.stand ?? 'cut' });
    for (const agent of agents) used += agent.underWay ?? 0;
    agents = [];
    for (let turns = int(0, 4); turns > 0; turns--) {
      turn();
      turnEnds();
    }
    // It ends while its agents work, perhaps in a turn.
    if (chance(0.3)) turn();
    for (let n = int(0, 3); n > 0; n--) work();
    for (const agent of agents) if (agent.stand !== 'works' || chance(0.5)) complete(agent);
    cli.next(KEPT[kept](cli, pick));
  }
  return off;
}

describe("a chat's tokens, whatever its CLI keeps of them", () => {
  for (const kept of Object.keys(KEPT) as (keyof typeof KEPT)[])
    it(`goes on from ${kept}`, () => {
      const wrong: string[] = [];
      for (let seed = 1; seed <= 400; seed++)
        for (const models of [[OPUS], [OPUS, HAIKU]])
          for (const off of converse(seed, kept, models))
            if (off !== 0) wrong.push(`${seed} ${models.length}: ${off}`);
      expect(wrong).toEqual([]);
    });
});
