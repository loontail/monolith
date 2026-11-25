// Hook runs (chat-structured.md 2; CT-2): what of the user's setup ran, how it ended and how long it
// took, never what it printed. `hookProblem` is live only: one masked line of a run that failed or
// blocked a call. Data to show only.

import { num, str, text } from './read';
import type { EventParsers } from './registry';

export type HookOutcome = 'success' | 'failed' | 'blocked' | 'cancelled';

export type HookEvent =
  | {
      type: 'hookRun';
      hookId: string;
      /** `PreToolUse`, `SessionStart`, … */
      event: string;
      /** The event and what it was about, as the CLI names it (`PreToolUse:Write`). */
      name: string;
      outcome: HookOutcome;
      exitCode: number | null;
      startedAt: number;
      durationMs: number | null;
      /** Its place among the starts of its process; null when its start was not seen. */
      order: number | null;
    }
  /** Runs of a second that were not kept one by one. */
  | { type: 'hooksSkipped'; skipped: number; startedAt: number }
  | { type: 'hookProblem'; hookId: string; text: string };

const OUTCOMES: readonly HookOutcome[] = ['success', 'failed', 'blocked', 'cancelled'];

export const hookParsers: EventParsers<HookEvent> = {
  hookRun: ({ p, base }) => {
    const startedAt = num(p.startedAt) ?? base.ts;
    const skipped = num(p.skipped);
    if (skipped !== null && skipped > 0) return { ...base, type: 'hooksSkipped', skipped, startedAt };
    const hookId = str(p.hookId);
    const name = str(p.name) ?? str(p.event);
    if (!hookId || !name) return null;
    return {
      ...base,
      type: 'hookRun',
      hookId,
      event: str(p.event) ?? (name.split(':')[0] as string),
      name,
      outcome: OUTCOMES.find((o) => o === p.outcome) ?? 'failed',
      exitCode: num(p.exitCode),
      startedAt,
      durationMs: num(p.durationMs),
      order: num(p.order),
    };
  },
  hookProblem: ({ p, base }) => {
    const hookId = str(p.hookId);
    const line = text(p.text).trim();
    return hookId && line ? { ...base, type: 'hookProblem', hookId, text: line } : null;
  },
};
