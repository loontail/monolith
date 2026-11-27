// Scheduled work (W3-01c; docs/design/redesign/agents-inbox.md 2.2): the CLI's own words for
// how often a pending wakeup or cron fires, what it will ask Claude (the call's own prompt,
// clipped), and the message "Cancel this schedule" sends. No control request cancels a cron or
// a wakeup (CronDelete and ScheduleWakeup `stop` are Claude's tools), so the only way is a
// message of the user's own, visible in the chat, sent on the user's click (hard constraint 4).
// Pure functions; nothing here writes anything.

import type { ScheduledJob } from '$lib/chat/events';
import type { ChatItem } from '$lib/chat/timeline.svelte';
import type { Value } from '$lib/ipc/client';

const MAX_PROMPT = 120;

type Obj = Record<string, Value>;
const obj = (v: Value | undefined): Obj | null =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v) ? v : null;
const str = (v: Value | undefined): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.replace(/\s+/gu, ' ').trim() : null;

/** What the call that scheduled a job said it will do, from its input (never stored by the runtime). */
export interface JobCall {
  /** CronCreate's `prompt`, or ScheduleWakeup's `prompt` or `reason`; clipped. */
  prompt: string | null;
  /** CronCreate's cron expression. */
  cron: string | null;
}

/** The scheduling call of a job in the timeline (top level or inside a block), if it is there. */
export function jobCall(
  job: Pick<ScheduledJob, 'toolUseId'>,
  find: (key: string) => ChatItem | undefined,
): JobCall {
  const item = job.toolUseId ? find(job.toolUseId) : undefined;
  const input = item && item.kind === 'tool' ? obj(item.input) : null;
  const prompt = str(input?.prompt) ?? str(input?.reason);
  return {
    prompt: prompt && prompt.length > MAX_PROMPT ? `${prompt.slice(0, MAX_PROMPT - 1)}…` : prompt,
    cron: str(input?.cron),
  };
}

/** "every 5 minutes" -> "Every 5 minutes" (the CLI's own words, first letter up). */
export function scheduleWords(job: Pick<ScheduledJob, 'humanSchedule'>): string | null {
  const words = job.humanSchedule?.trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : null;
}

/**
 * The message "Cancel this schedule" sends: plain words that name the job by its id and what it
 * does, so Claude can call CronDelete (or stop the wakeup).
 */
export function cancelMessage(job: ScheduledJob, call: JobCall, clock: (ms: number) => string): string {
  const what = [job.humanSchedule?.trim() || null, call.prompt ? `“${call.prompt}”` : null]
    .filter(Boolean)
    .join(', ');
  if (job.source === 'cron') {
    const id = job.id.replace(/^cron:/u, '');
    return `Please cancel the scheduled job ${id}${what ? ` (${what})` : ''}.`;
  }
  const when = job.nextFireAt !== null ? ` at ${clock(job.nextFireAt)}` : '';
  return `Please cancel the wakeup you scheduled${when}${call.prompt ? ` (“${call.prompt}”)` : ''} and do not schedule another one.`;
}
