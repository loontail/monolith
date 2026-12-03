// The mark of a chat: one function for the side bar,
// the project row, the tab and the Inbox, so they always agree. Marks mean one thing: the
// spinner works, amber needs the user, green is a new result, red failed (a turn the app's exit cut
// and one the CLI refused at a plan limit too). A chat's tile in the side bar and in Search, and the
// ring of the tab strip's head, have two colours only: a new result is amber there too
// (`TILE_STATUS`). A limit's name says until when, never what else could go on (hard constraint 5).

import { isAgentWork, type LiveTask } from '$lib/chat/events';
import { formatMoment } from '$lib/chat/format';
import { rowState } from '$lib/chats';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { LimitStop, SessionListItem } from '$lib/ipc/client';

/** Strongest first, as `chatMark` decides. */
export const CHAT_MARKS = ['needsYou', 'working', 'failed', 'result'] as const;
export type ChatMark = (typeof CHAT_MARKS)[number];

/** What is read of a chat whose events this run follows. */
export interface LiveFacts {
  readonly parts: { readonly activity: { readonly liveTasks: readonly LiveTask[] } };
}

/** What is read of a chat in the list. */
export type MarkItem = Pick<SessionListItem, 'session' | 'openInteractions'> & {
  interrupted?: boolean;
  limitStop?: LimitStop | null;
};

/**
 * Agents, workflows, MCP tasks, cloud sessions or tasks of an unknown kind run in the chat (the
 * CLI's own live set). A command or a watcher alone is not work: a dev server runs on while the
 * chat is done.
 */
export function agentsWorking(live: LiveFacts | null | undefined): boolean {
  return live?.parts.activity.liveTasks.some((t) => isAgentWork(t.kind)) ?? false;
}

/**
 * A chat's mark, strongest first: an open card or a block; a turn that runs, or its agents; a
 * failure, a turn the app's exit cut, or a turn refused at a limit with nothing sent since
 * (`limitStop`, which the next prompt or turn end clears); a finished answer not opened yet
 * (`unseen`).
 */
export function chatMark(
  item: MarkItem,
  live: LiveFacts | null | undefined,
  unseen: boolean,
): ChatMark | null {
  const state = rowState(item, unseen);
  if (state === 'attention' || item.openInteractions > 0) return 'needsYou';
  if (state === 'working' || agentsWorking(live)) return 'working';
  if (state === 'error' || state === 'interrupted' || item.limitStop) return 'failed';
  return state === 'result' ? 'result' : null;
}

/** A mark's name, for its tooltip and the screen reader. */
export const MARK_NAME: Readonly<Record<ChatMark, MessageKey>> = {
  needsYou: 'mark.needsYou',
  working: 'mark.working',
  failed: 'mark.failed',
  result: 'mark.result',
};

type Translate = (key: MessageKey, params?: Params) => string;

/**
 * What a limit stop says: until when the window that refused the turn is closed, while it is;
 * used-up included usage has no such time.
 */
export function limitStopText(stop: LimitStop, t: Translate, now: number): string {
  if (stop.window === 'credits') return t('mark.limit.credits');
  const at = stop.resetsAt ?? null;
  return at !== null && at > now ? t('mark.limit.until', { time: formatMoment(at, now) }) : t('mark.limit');
}

/**
 * The name of this chat's mark: a cut turn and a turn refused at a limit say so instead of
 * "Failed"; a process that failed since is "Failed". `now`: the limit's time is said while ahead.
 */
export function markText(mark: ChatMark, item: MarkItem, t: Translate, now: number): string {
  if (mark !== 'failed') return t(MARK_NAME[mark]);
  if (rowState(item) === 'interrupted') return t('mark.interrupted');
  return limitOnly(mark, item) && item.limitStop ? limitStopText(item.limitStop, t, now) : t('mark.failed');
}

/**
 * The chat's red mark says a limit's stop and nothing worse: no cut turn, no process that failed
 * since. The tab says it quietly (a clock); the chat's own card is where it is loud.
 */
export function limitOnly(mark: ChatMark | null, item: MarkItem): boolean {
  if (mark !== 'failed' || !item.limitStop) return false;
  const state = rowState(item);
  return state !== 'error' && state !== 'interrupted';
}
