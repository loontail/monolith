// Context and plan usage as the UI shows it (W3-05): the context ring's fill, the effort
// cap, plan windows (latest per window, greyed after their reset), and the rule an open
// Usage view follows when it asks the runtime for data (decision D1 (a), ADR 0009).

import type { ContextReport, RateLimit } from './events';
import type { UsageTotals } from './timeline.svelte';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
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

/** `old` with `fresh` merged in: per window (and label) the later report wins. */
export function mergeWindows(old: readonly RateLimit[], fresh: readonly RateLimit[]): RateLimit[] {
  const out = [...old];
  for (const w of fresh) {
    const i = out.findIndex((o) => o.window === w.window && o.label === w.label);
    if (i < 0) out.push(w);
    else if ((out[i] as RateLimit).at <= w.at) out[i] = w;
  }
  return out;
}

/** The window reset since it was reported: its figure is stale (shown greyed). */
export const isPast = (w: RateLimit, now: number): boolean => w.resetsAt !== null && w.resetsAt <= now;

/** The order windows show in: five-hour, weekly, the scoped weeklies, the rest. */
const ORDER = ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet', 'model_scoped'];
export const sortWindows = (windows: readonly RateLimit[]): RateLimit[] =>
  [...windows].sort((a, b) => {
    const ra = ORDER.indexOf(a.window);
    const rb = ORDER.indexOf(b.window);
    return (ra < 0 ? ORDER.length : ra) - (rb < 0 ? ORDER.length : rb);
  });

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

/** The label key of a known window; others show as the CLI names them. */
export const WINDOW_LABEL: Readonly<Record<string, MessageKey>> = {
  five_hour: 'usage.window.fiveHour',
  seven_day: 'usage.window.sevenDay',
  seven_day_opus: 'usage.window.sevenDayOpus',
  seven_day_sonnet: 'usage.window.sevenDaySonnet',
  seven_day_oauth_apps: 'usage.window.sevenDayApps',
  overage: 'usage.window.overage',
};

/** A window's label: its known name, "Weekly, <label>" for a model-scoped one, else as named. */
export function windowLabel(
  w: Pick<RateLimit, 'window' | 'label'>,
  t: (key: MessageKey, params?: Params) => string,
): string {
  if (w.window === 'model_scoped') return t('usage.window.scoped', { label: w.label ?? '?' });
  const key = WINDOW_LABEL[w.window];
  return key ? t(key) : w.window;
}

/** A time within a day as its clock time, a later one with its weekday. */
export function formatWhen(ts: number, now: number): string {
  const d = new Date(ts);
  if (Math.abs(ts - now) < 20 * 3_600_000)
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}
