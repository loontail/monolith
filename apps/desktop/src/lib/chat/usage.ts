// Context and plan usage as the UI shows it (W3-05): how much context is left, the effort cap,
// plan windows (latest per window, greyed after their reset).

import type { RateLimit } from './events';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import { EFFORTS, type EffectiveSettings, type Effort } from '$lib/runtime/types';

/** CH's "context left" (2.12) and the Usage bar's attention tone: at most this share is left. */
export const CONTEXT_LEFT = 0.2;

/**
 * Whether the context is nearly full: 20 % or less left of the auto-compact threshold, else of
 * the window. One function for the chat and the Context panel.
 */
export function contextLeft(used: number, window: number | null, autoCompactAt: number | null): boolean {
  const limit = autoCompactAt ?? window;
  if (limit === null || limit <= 0) return false;
  return (limit - used) / limit <= CONTEXT_LEFT;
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
