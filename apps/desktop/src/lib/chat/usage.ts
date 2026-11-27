// Context usage as the UI shows it (W3-05): the context ring's fill, the effort cap, and the rule
// an open Usage view follows when it asks the runtime for data (decision D1 (a), ADR 0009).

import type { ContextReport } from './events';
import type { UsageTotals } from './timeline.svelte';
import { EFFORTS, type EffectiveSettings, type Effort } from '$lib/runtime/types';

/** The ring turns amber at this share of the window (ux-audit P2-6). */
export const CONTEXT_WARN = 0.9;

export interface ContextFill {
  /** What the context held after the last API response. */
  tokens: number;
  /** The window it is measured against; null while no turn named it. */
  window: number | null;
  /** tokens / window (0-1, may pass 1); null without a window. */
  share: number | null;
  /** At or above CONTEXT_WARN. */
  warn: boolean;
  /** Where the CLI compacts on its own, when a Usage view's read said. */
  autoCompactAt: number | null;
}

/**
 * The ring's figure: the last turn's usage (no request), measured against the main
 * model's window; the latest breakdown a Usage view read fills in what a turn does not
 * say (the window, where auto-compact starts). Null before any usage.
 */
export function contextFill(usage: UsageTotals, report: ContextReport | null): ContextFill | null {
  const tokens = usage.contextTokens;
  if (tokens === null) return null;
  const window = usage.contextWindow ?? report?.maxTokens ?? null;
  const share = window && window > 0 ? tokens / window : null;
  const autoCompactAt = report?.autoCompactEnabled === false ? null : (report?.autoCompactThreshold ?? null);
  return { tokens, window, share, warn: share !== null && share >= CONTEXT_WARN, autoCompactAt };
}

/** The composer shows what is left of the context from this share on (chat.md 2.12). */
export const CONTEXT_LOW = 0.2;

/**
 * The share of the context still free, of where the CLI compacts on its own when that is known,
 * else of the window (0 to 1); null while no figure is known.
 */
export function contextLeft(fill: ContextFill | null): number | null {
  if (!fill) return null;
  const of = fill.autoCompactAt ?? fill.window;
  if (!of || of <= 0) return null;
  return Math.min(1, Math.max(0, 1 - fill.tokens / of));
}

/** How the effort the CLI applies differs from the one picked, if it does. */
export type EffortGap = { kind: 'capped' | 'differs'; level: Effort | 'ultracode' } | null;

const rank = (level: Effort | 'ultracode'): number =>
  level === 'ultracode' ? EFFORTS.indexOf('xhigh') : EFFORTS.indexOf(level);

/**
 * The picked level against the applied one (`get_settings` `applied.effort`): "capped"
 * when the CLI runs a lower level, "differs" otherwise; null when they match or either is
 * unknown (Default picks the model's level, which is never a cap).
 */
export function effortGap(
  picked: Effort | null,
  ultracode: boolean,
  effective: EffectiveSettings | null,
): EffortGap {
  const applied = effective?.effort ?? null;
  if (picked === null || applied === null) return null;
  if (applied === picked || (applied === 'ultracode' && ultracode)) return null;
  return { kind: rank(applied) < rank(picked) ? 'capped' : 'differs', level: applied };
}

/**
 * When an open Usage view asks the runtime for the context breakdown and the applied
 * effort (D1 (a)): once when it opens on a running chat, and at most once after each
 * finished turn while it stays open and visible. A view that opens while no process runs
 * uses up its open; the next finished turn asks. Closing (or the window hidden) starts
 * over. The runtime bounds the requests anyway (one of each kind per turn); this keeps
 * the view from even calling more often. Always-visible chips never use it.
 */
export class UsageReads {
  /** The chat the view shows now. */
  #id: string | null = null;
  /** The finished-turn count at the last ask (or at an open with nothing to ask). */
  #last: number | null = null;

  constructor(private readonly ask: (id: string) => void) {}

  /**
   * The view's state changed: the chat it shows (null: none), whether it is open and on
   * screen, whether the chat's process runs, and its finished turns. Returns whether it
   * asked now.
   */
  update(id: string | null, visible: boolean, running: boolean, turns: number): boolean {
    if (id !== this.#id) {
      // Another chat in the same view: that chat's view opens now.
      this.#id = id;
      this.#last = null;
    }
    if (!visible || id === null) {
      this.#last = null;
      return false;
    }
    if (this.#last === turns) return false;
    if (!running) {
      // Nothing runs to ask; the open is used up (the next finished turn asks).
      this.#last ??= turns;
      return false;
    }
    this.#last = turns;
    this.ask(id);
    return true;
  }
}

/** A time within a day as its clock time, a later one with its weekday. */
export function formatWhen(ts: number, now: number): string {
  const d = new Date(ts);
  if (Math.abs(ts - now) < 20 * 3_600_000)
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}
