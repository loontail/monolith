// A chat's tokens by model (docs/design/redesign/agents-inbox.md 2.0, chat-structured.md 24):
// the CLI's last running totals (`modelUsage`: every call, subagents and, after a resume,
// earlier processes included) plus the responses since then, so the number moves while a turn
// or an agent works. Two things the totals alone do not say:
//
// - What a process that resumes the conversation goes on from. After a process that ended well
//   it is its totals (V1, b2 and b4); after a hard end, or after another session of the folder,
//   it may be the last result's, an earlier process's, a part of them or nothing (not recorded).
//   So a process's first report is compared with what the chat's earlier ones may have left
//   (`restored`), and what the CLI does not have stays counted.
// - A response may be under way when a turn ends: it has been seen, but the totals do not have
//   it yet. Only the newest one of an agent that works can be; it stays counted. One that was
//   cut (a stopped agent's, an interrupted turn's) may never get there.
//
// `/clear` starts a new conversation: its tokens count from there.

import { countOnce, type ModelUsage, type Usage } from './tokens';
import {
  explain,
  minus,
  NOTHING,
  plus,
  restored,
  sum,
  together,
  within,
  type Open,
  type Response,
  type State,
  type Totals,
} from './totals';

/** One model's part of a chat's tokens. */
export interface ModelTokens {
  /** The model's id, as the provider names it. */
  model: string;
  /** Its tokens, each once (`countOnce`). */
  tokens: number;
  /** What they are made of, and the cache reads beside them. */
  usage: Usage;
}

/** An agent now: it may be at a response, its last one may have been cut, or it answered. */
export type AgentStand = 'works' | 'cut' | 'done';

/** What is known when a turn ended besides the totals, and when a process did. */
export interface Ended {
  /** Where an agent stands, by its call and its id (it may work, if not said). */
  agent?: (call: string, agent: string) => AgentStand;
  /** It was cut, and with it perhaps the main conversation's last response. */
  cut?: boolean;
}

/** How many states of earlier processes a first report is compared with. */
const MAX_STATES = 64;
/** From how many of them a process that gave no report may have gone on. */
const MAX_FROM = 16;
/** How many responses may be open, the newest (selections of them are compared). */
const MAX_OPEN = 8;

/** One key per model: the long-context mark, a date and the case do not make another one. */
const keyOf = (model: string): string =>
  model
    .trim()
    .toLowerCase()
    .replace(/\[1m\]$/u, '')
    .replace(/-\d{8}$/u, '');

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
  /** Responses since then, by call and message id, oldest first. */
  #since = new Map<string, Response>();
  /** The responses the last report has: reported again, they count no more. */
  #counted = new Set<string>();
  /** What earlier processes may have left, newest first: a later one may go on from it. */
  #states: readonly State[] = [];
  /** No report came from the running process yet. */
  #fresh = false;
  /** How a model's id was first written. */
  readonly #names = new Map<string, string>();
  /** The main conversation's model, for a response that names none. */
  #main = '';

  /** A response of the main conversation (`usageUpdated`); its last figures count. */
  main(messageId: string, model: string | null, usage: Usage): void {
    if (this.#respond('', '', messageId, model, usage) && model) this.#main = model;
  }

  /** A response inside a call: a subagent's, a forked skill's (`agentUsage`). */
  agent(
    toolUseId: string,
    messageId: string,
    model: string | null,
    usage: Usage,
    agentId: string | null = null,
  ): void {
    this.#respond(toolUseId, agentId ?? '', messageId, model, usage);
  }

  /** A turn ended with the CLI's running totals (`modelUsage`). */
  turnCompleted(rows: readonly ModelUsage[], end: Ended = {}): void {
    if (rows.length === 0) return;
    const reported = new Map<string, Usage>();
    for (const row of rows) {
      const key = this.#key(row.model);
      reported.set(key, plus(reported.get(key), row));
    }
    const { sure, open } = this.#responses(end);
    let known = this.#reported;
    if (this.#fresh) {
      known = this.#since.size === 0 ? reported : restored(this.#states, reported, sure, open);
      // Of that state, the CLI has no more than the report holds besides this process's own.
      this.#before = minus(this.#before, within(known, minus(reported, sure)));
      this.#fresh = false;
    }
    // A response under way that the totals turn out not to have stays counted.
    const { taken } = explain(reported, known, sure, open);
    const held = new Set(open.filter((o) => o.works && !taken.includes(o)).map((o) => o.key));
    this.#counted = new Set([...this.#since.keys()].filter((key) => !held.has(key)));
    this.#since = new Map([...this.#since].filter(([key]) => held.has(key)));
    this.#reported = reported;
    this.#version += 1;
  }

  /** A process of the chat started, after the last one ended as `end` says. */
  processStarted(end: Ended = {}): void {
    const totals = this.#totals();
    // What the last process may have left: its last report (while it gave none, the newest of
    // what it may have gone on from itself), with and without the responses since.
    const { sure, open } = this.#responses({ ...end, cut: true });
    const from: readonly State[] = this.#fresh
      ? [...this.#states.slice(0, MAX_FROM), { totals: NOTHING, open: [] }]
      : [{ totals: this.#reported, open: [] }];
    const all = this.#since.size > 0 ? from : [];
    this.#states = [
      ...all.map((state) => ({
        totals: together([state.totals, sure], []),
        open: [...open, ...state.open].slice(0, MAX_OPEN),
      })),
      ...(this.#fresh ? [] : from),
      ...this.#states,
    ]
      .filter((state) => state.totals.size > 0 || state.open.length > 0)
      .slice(0, MAX_STATES);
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
    this.#states = [];
    this.#fresh = false;
    this.#version += 1;
  }

  /** Counts a response; false for one that used nothing or that the totals have. */
  #respond(call: string, agent: string, messageId: string, model: string | null, usage: Usage): boolean {
    const key = `${call}\n${messageId}`;
    if (this.#counted.has(key) || (countOnce(usage) <= 0 && usage.cacheRead <= 0)) return false;
    this.#since.set(key, { call, agent, model: this.#key(model ?? this.#main), usage });
    this.#version += 1;
    return true;
  }

  #key(model: string): string {
    const key = keyOf(model);
    if (key !== '' && !this.#names.has(key)) this.#names.set(key, model.trim().replace(/\[1m\]$/iu, ''));
    return key;
  }

  #totals(): Totals {
    return together([this.#before, this.#reported], this.#since.values());
  }

  /**
   * The responses since the last report: what the totals have of them for sure, and the open
   * ones, newest first: the last of each agent that did not answer, and the main conversation's
   * when the turn was cut. An earlier one is complete.
   */
  #responses({ agent: stand = () => 'works', cut = false }: Ended): { sure: Totals; open: readonly Open[] } {
    const seen = new Set<string>();
    const open: Open[] = [];
    const rest: Response[] = [];
    for (const [key, response] of [...this.#since].reverse()) {
      const { call, agent } = response;
      const who = agent || call;
      const at = seen.has(who) ? 'done' : call !== '' ? stand(call, agent) : cut ? 'cut' : 'done';
      seen.add(who);
      if (at === 'done' || open.length === MAX_OPEN) rest.push(response);
      else open.push({ key, ...response, works: at === 'works' });
    }
    return { sure: together([], rest), open };
  }
}
/* eslint-enable svelte/prefer-svelte-reactivity */
