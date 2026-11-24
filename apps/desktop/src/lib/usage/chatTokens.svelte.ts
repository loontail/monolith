// A chat's tokens by model (docs/design/redesign/agents-inbox.md 2.0, chat-structured.md 24):
// the CLI's last running totals (`modelUsage`: every call, subagents and, after a resume,
// earlier processes included) plus the responses since then, so the number moves while a turn
// or an agent works. Two things the totals alone do not say:
//
// - A process that resumes the conversation goes on from its totals (V1, b2 and b4), but need
//   not: what it does after a hard end, or after another session of the folder, is not
//   recorded. So the first report of a process is compared with nothing and with the totals
//   the chat's earlier processes ended with.
// - A background agent's response may be under way when the turn that started it ends: it has
//   been seen, but the totals do not have it yet.
//
// `/clear` starts a new conversation: its tokens count from there.

import { countOnce, type ModelUsage, type Usage } from './tokens';

/** One model's part of a chat's tokens. */
export interface ModelTokens {
  /** The model's id, as the provider names it. */
  model: string;
  /** Its tokens, each once (`countOnce`). */
  tokens: number;
  /** What they are made of, and the cache reads beside them. */
  usage: Usage;
}

/** Usage by model (`keyOf`). */
type Totals = ReadonlyMap<string, Usage>;

interface Response {
  /** The call it ran in, '' for the main conversation. */
  call: string;
  model: string;
  usage: Usage;
  /** It stayed counted at a turn's end whose totals did not have it. */
  held: boolean;
}

const NOTHING: Totals = new Map();
/** How many ends of processes are compared with a first report. */
const MAX_ENDS = 64;

/** One key per model: the long-context mark, a date and the case do not make another one. */
const keyOf = (model: string): string =>
  model
    .trim()
    .toLowerCase()
    .replace(/\[1m\]$/u, '')
    .replace(/-\d{8}$/u, '');

const plus = (a: Usage | undefined, b: Usage): Usage => ({
  input: (a?.input ?? 0) + b.input,
  output: (a?.output ?? 0) + b.output,
  cacheRead: (a?.cacheRead ?? 0) + b.cacheRead,
  cacheWrite: (a?.cacheWrite ?? 0) + b.cacheWrite,
});

const less = (a: Usage, b: Usage | undefined): Usage => ({
  input: Math.max(0, a.input - (b?.input ?? 0)),
  output: Math.max(0, a.output - (b?.output ?? 0)),
  cacheRead: Math.max(0, a.cacheRead - (b?.cacheRead ?? 0)),
  cacheWrite: Math.max(0, a.cacheWrite - (b?.cacheWrite ?? 0)),
});

const tokensOf = (usage: Usage | undefined): number => (usage ? countOnce(usage) : 0);

function sum(totals: Totals): number {
  let n = 0;
  for (const usage of totals.values()) n += countOnce(usage);
  return n;
}

// Plain maps, not state: views read `models` and `total`, which follow `#version`.
/* eslint-disable svelte/prefer-svelte-reactivity */
export class ChatTokens {
  #version = $state(0);
  /** The models this conversation used, most tokens first, the running turn included. */
  readonly models: readonly ModelTokens[] = $derived.by(() => {
    void this.#version;
    return [...this.#totals()]
      .map(([key, usage]) => ({ model: this.#names.get(key) ?? key, tokens: countOnce(usage), usage }))
      .filter((m) => m.tokens > 0 && m.model !== '')
      .sort((a, b) => b.tokens - a.tokens || a.model.localeCompare(b.model));
  });
  /** All of its tokens. */
  readonly total: number = $derived.by(() => {
    void this.#version;
    return sum(this.#totals());
  });

  /** What the chat used before the running process that its CLI's totals do not have. */
  #before: Totals = NOTHING;
  /** The CLI's totals at the last turn end of the running process. */
  #reported: Totals = NOTHING;
  /** Responses since then, by call and message id. */
  #since = new Map<string, Response>();
  /** The responses the last report has: reported again, they count no more. */
  #counted = new Set<string>();
  /** The totals the CLI had when its processes ended: what a later one may go on from. */
  #ends: Totals[] = [];
  /** No report came from the running process yet. */
  #fresh = false;
  /** How a model's id was first written. */
  readonly #names = new Map<string, string>();
  /** The main conversation's model, for a response that names none. */
  #main = '';

  /** A response of the main conversation (`usageUpdated`); its last figures count. */
  main(messageId: string, model: string | null, usage: Usage): void {
    if (this.#respond('', messageId, model, usage) && model) this.#main = model;
  }

  /** A response inside a call: a subagent's, a forked skill's (`agentUsage`). */
  agent(toolUseId: string, messageId: string, model: string | null, usage: Usage): void {
    this.#respond(toolUseId, messageId, model, usage);
  }

  /** A turn ended with the CLI's running totals (`modelUsage`). */
  turnCompleted(rows: readonly ModelUsage[]): void {
    if (rows.length === 0) return;
    const reported = new Map<string, Usage>();
    for (const row of rows) {
      const key = this.#key(row.model);
      reported.set(key, plus(reported.get(key), row));
    }
    let known = this.#reported;
    if (this.#fresh) {
      known = this.#restored(reported);
      this.#before = new Map([...this.#before].map(([key, usage]) => [key, less(usage, known.get(key))]));
      this.#fresh = false;
    }
    // What the responses add up to beyond what the totals grew by: agents' that are under way
    // (the newest), each held over one turn's end. The main conversation's are complete.
    let missing = -(sum(reported) - sum(known));
    for (const { usage } of this.#since.values()) missing += countOnce(usage);
    const held = new Map<string, Response>();
    for (const [key, response] of [...this.#since].reverse()) {
      const tokens = countOnce(response.usage);
      if (response.call === '' || response.held || 2 * missing < tokens) continue;
      held.set(key, { ...response, held: true });
      missing -= tokens;
    }
    this.#counted = new Set([...this.#since.keys()].filter((key) => !held.has(key)));
    this.#since = new Map([...held].reverse());
    this.#reported = reported;
    this.#version += 1;
  }

  /** A process of the chat started: its CLI counts from what it restored, or from nothing. */
  processStarted(): void {
    const totals = this.#totals();
    // What the CLI counted until now; without a report of it, what it went on from is open.
    const ends = this.#fresh ? [this.#sum(), totals] : [this.#sum(this.#reported)];
    this.#ends = [...this.#ends, ...ends.filter((end) => end.size > 0)].slice(-MAX_ENDS);
    this.#before = totals;
    this.#reported = NOTHING;
    this.#since = new Map();
    this.#counted = new Set();
    this.#fresh = totals.size > 0;
  }

  /** The conversation started over (`/clear`). */
  reset(): void {
    this.#before = NOTHING;
    this.#reported = NOTHING;
    this.#since = new Map();
    this.#counted = new Set();
    this.#ends = [];
    this.#fresh = false;
    this.#version += 1;
  }

  /** Counts a response; false for one that used nothing or that the totals have. */
  #respond(call: string, messageId: string, model: string | null, usage: Usage): boolean {
    const key = `${call}\n${messageId}`;
    if (this.#counted.has(key) || (countOnce(usage) <= 0 && usage.cacheRead <= 0)) return false;
    this.#since.set(key, { call, model: this.#key(model ?? this.#main), usage, held: false });
    this.#version += 1;
    return true;
  }

  #key(model: string): string {
    const key = keyOf(model);
    if (key !== '' && !this.#names.has(key)) this.#names.set(key, model.trim().replace(/\[1m\]$/iu, ''));
    return key;
  }

  #totals(): Totals {
    return this.#sum(this.#before, this.#reported);
  }

  /** `totals` and the responses since the last report. */
  #sum(...totals: readonly Totals[]): Totals {
    const out = new Map<string, Usage>();
    for (const part of totals) for (const [key, usage] of part) out.set(key, plus(out.get(key), usage));
    for (const { model, usage } of this.#since.values()) out.set(model, plus(out.get(model), usage));
    return out;
  }

  /**
   * What the process's CLI went on from, by its first report: that report holds it, the main
   * conversation's responses since, and some or all of its agents'. Of nothing and the totals
   * the chat's processes ended with, the nearest (of two as near, the larger).
   */
  #restored(reported: Totals): Totals {
    const main = new Map<string, number>();
    const agents = new Map<string, number>();
    for (const { call, model, usage } of this.#since.values()) {
      const part = call === '' ? main : agents;
      part.set(model, (part.get(model) ?? 0) + countOnce(usage));
    }
    let best = NOTHING;
    let off = Infinity;
    for (const totals of [NOTHING, ...this.#ends]) {
      let distance = 0;
      for (const key of new Set([...reported.keys(), ...totals.keys()])) {
        const tokens = tokensOf(totals.get(key));
        const most = tokensOf(reported.get(key)) - (main.get(key) ?? 0);
        const least = most - (agents.get(key) ?? 0);
        distance += Math.max(0, tokens - most, least - tokens);
      }
      if (distance > off || (distance === off && sum(totals) < sum(best))) continue;
      best = totals;
      off = distance;
    }
    return best;
  }
}
/* eslint-enable svelte/prefer-svelte-reactivity */
