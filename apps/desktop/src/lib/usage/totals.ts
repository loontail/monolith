// What a chat's totals are made of (chatTokens.svelte.ts): usage by model, the responses a
// report of the CLI may not have, and which state of an earlier process it goes on from. Pure
// functions.

import { countOnce, type Usage } from './tokens';

/** Usage by model. */
export type Totals = ReadonlyMap<string, Usage>;

/** An API response. */
export interface Response {
  /** The call it ran in, '' for the main conversation. */
  call: string;
  /** Its agent's id, '' when the CLI named none. */
  agent: string;
  model: string;
  usage: Usage;
}

/** A response that totals may have or not. */
export interface Open extends Response {
  key: string;
  /** It may be under way: then they will have it. */
  works: boolean;
}

/** What a process may have left: totals, and responses that may be in them too. */
export interface State {
  totals: Totals;
  open: readonly Open[];
}

export const NOTHING: Totals = new Map();

/**
 * An explanation of a report is as far off as the tokens of the report that it does not explain
 * (calls no response showed, the output of an agent's responses). Tokens that the report lacks
 * weigh less when an earlier process counted them, which a CLI may lose, and more when a response
 * of this one used them: the totals have no less of it than was seen.
 */
const LOST = 1 / 4;
const EXCESS = 4;

const each = (a: Usage | undefined, b: Usage | undefined, of: (a: number, b: number) => number): Usage => ({
  input: of(a?.input ?? 0, b?.input ?? 0),
  output: of(a?.output ?? 0, b?.output ?? 0),
  cacheRead: of(a?.cacheRead ?? 0, b?.cacheRead ?? 0),
  cacheWrite: of(a?.cacheWrite ?? 0, b?.cacheWrite ?? 0),
});

export const plus = (a: Usage | undefined, b: Usage): Usage => each(a, b, (x, y) => x + y);

/** Totals and what responses used, together. */
export function together(totals: readonly Totals[], responses: Iterable<Response>): Totals {
  const out = new Map<string, Usage>();
  for (const part of totals) for (const [model, usage] of part) out.set(model, plus(out.get(model), usage));
  for (const { model, usage } of responses) out.set(model, plus(out.get(model), usage));
  return out;
}

const byModel = (a: Totals, b: Totals, of: (a: number, b: number) => number): Totals =>
  new Map([...a].map(([model, usage]) => [model, each(usage, b.get(model), of)]));

/** `a` without `b`, count by count, none below zero. */
export const minus = (a: Totals, b: Totals): Totals => byModel(a, b, (x, y) => Math.max(0, x - y));

/** As much of `a` as `b` holds. */
export const within = (a: Totals, b: Totals): Totals => byModel(a, b, Math.min);

const tokensOf = (usage: Usage | undefined): number => (usage ? countOnce(usage) : 0);

/** All tokens of `totals`. */
export function sum(totals: Totals): number {
  let n = 0;
  for (const usage of totals.values()) n += countOnce(usage);
  return n;
}

/** Which of `open` are most likely among `n` tokens, and how far off that is. */
function among(n: number, open: readonly Open[]): { taken: readonly Open[]; off: number } {
  const off = (left: number) => (left < 0 ? -left * EXCESS : left);
  const all = open.reduce((tokens, o) => tokens + countOnce(o.usage), 0);
  const [first, ...rest] = open;
  if (!first || n >= all) return { taken: open, off: off(n - all) };
  if (n <= 0) return { taken: [], off: off(n) };
  const without = among(n, rest);
  const having = among(n - countOnce(first.usage), rest);
  return having.off < without.off ? { taken: [first, ...having.taken], off: having.off } : without;
}

/**
 * A report as a state, the responses it surely has and some or all of `open` (newest first; of
 * two as likely it has the older): which of these, and how far off that explanation is.
 */
export function explain(
  report: Totals,
  state: Totals,
  sure: Totals,
  open: readonly Open[],
): { taken: readonly Open[]; off: number } {
  const taken: Open[] = [];
  let off = 0;
  for (const model of new Set([...report.keys(), ...state.keys()])) {
    const rest = tokensOf(report.get(model)) - tokensOf(state.get(model)) - tokensOf(sure.get(model));
    if (rest < 0) {
      off -= rest * LOST;
      continue;
    }
    const own = among(
      rest,
      open.filter((o) => o.model === model),
    );
    taken.push(...own.taken);
    off += own.off;
  }
  return { taken, off };
}

/**
 * What a process went on from, by its first report: of `states` (the likeliest first) and of
 * nothing, the one that explains it best.
 */
export function restored(
  states: readonly State[],
  report: Totals,
  sure: Totals,
  open: readonly Open[],
): Totals {
  let best: Totals = NOTHING;
  let off = Infinity;
  for (const state of [...states, { totals: NOTHING, open: [] }]) {
    const found = explain(report, state.totals, sure, [...open, ...state.open]);
    if (found.off >= off) continue;
    best = together(
      [state.totals],
      found.taken.filter((o) => state.open.includes(o)),
    );
    off = found.off;
    if (off === 0) break;
  }
  return best;
}
