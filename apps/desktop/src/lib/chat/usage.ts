// Context usage as the UI shows it (W3-05): how much context is left and the effort cap.

import { EFFORTS, type EffectiveSettings, type Effort } from '$lib/runtime/types';

/**
 * What is left of the context from this share on: the composer shows it (chat.md 2.12) and the
 * Context panel's Usage bar takes the attention tone (context-tools.md 2.5).
 */
export const CONTEXT_LOW = 0.2;

/**
 * The share of the context still free (0 to 1), of where the CLI compacts on its own when that is
 * known, else of the window; null while neither is known. One function for the chat and the
 * Context panel.
 */
export function contextLeft(
  used: number,
  window: number | null,
  autoCompactAt: number | null,
): number | null {
  const of = autoCompactAt ?? window;
  if (of === null || of <= 0) return null;
  return Math.min(1, Math.max(0, (of - used) / of));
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

/** A time within a day as its clock time, a later one with its weekday. */
export function formatWhen(ts: number, now: number): string {
  const d = new Date(ts);
  if (Math.abs(ts - now) < 20 * 3_600_000)
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}
