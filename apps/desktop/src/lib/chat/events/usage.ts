// Usage reports (chat-structured.md 2): context and cost, and the plan's rate limits.

import type { Value } from '$lib/ipc/client';
import { num, obj, str } from './read';
import type { EventParsers } from './registry';

export interface RateLimit {
  /** e.g. "five_hour", "seven_day". */
  window: string;
  usedPercent: number | null;
  resetsAt: number | null;
}

export type UsageEvent =
  | { type: 'usage'; contextTokens: number | null; contextPercent: number | null; costUsd: number | null }
  | { type: 'rateLimits'; limits: RateLimit[] };

function rateLimits(v: Value | undefined): RateLimit[] {
  const out: RateLimit[] = [];
  const add = (window: string, raw: Value | undefined) => {
    const r = obj(raw);
    if (!r) return;
    out.push({
      window: str(r.window) ?? window,
      usedPercent: num(r.usedPercent) ?? num(r.used_percentage) ?? num(r.utilization),
      resetsAt: num(r.resetsAt) ?? num(r.resets_at),
    });
  };
  if (Array.isArray(v)) v.forEach((r, i) => add(String(i), r));
  else for (const [window, raw] of Object.entries(obj(v) ?? {})) add(window, raw);
  return out;
}

export const usageParsers: EventParsers<UsageEvent> = {
  usageUpdated: ({ p, base }) => ({
    ...base,
    type: 'usage',
    contextTokens: num(p.contextTokens) ?? num(obj(p.usage)?.contextTokens),
    contextPercent: num(p.contextPercent) ?? num(obj(p.contextWindow)?.usedPercentage),
    costUsd: num(p.costUsd) ?? num(obj(p.cost)?.totalCostUsd),
  }),
  rateLimitUpdated: ({ p, base }) => {
    // One window per event (`rateLimitType`, `utilization`, `resetsAt`), or a list.
    const one = str(p.rateLimitType);
    const limits = rateLimits(p.rateLimits);
    if (one) {
      const used = num(p.utilization);
      limits.push({
        window: one,
        usedPercent: used === null ? null : used <= 1 ? used * 100 : used,
        resetsAt: num(p.resetsAt),
      });
    }
    return { ...base, type: 'rateLimits', limits };
  },
};
