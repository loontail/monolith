// The mark of a chat: one function for the side bar,
// the project row, the tab and the Inbox, so they always agree. Marks mean one thing: the
// spinner works, amber needs the user, green is a new result, red failed. A chat's tile in the side
// bar and in Search, and the ring of the tab strip's head, have two colours only: a new result is
// amber there too (`TILE_STATUS`).

import { isAgentWork, type LiveTask } from '$lib/chat/events';
import { rowState } from '$lib/chats';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type { SessionListItem } from '$lib/ipc/client';

/** Strongest first: the order `strongest` and a collapsed project use. */
export const CHAT_MARKS = ['needsYou', 'working', 'failed', 'result'] as const;
export type ChatMark = (typeof CHAT_MARKS)[number];

/** What is read of a chat whose events this run follows. */
export interface LiveFacts {
  readonly parts: { readonly activity: { readonly liveTasks: readonly LiveTask[] } };
}

/** What is read of a chat in the list. */
export type MarkItem = Pick<SessionListItem, 'session' | 'openInteractions'> & { interrupted?: boolean };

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
 * failure, or a turn the app's exit cut; a finished answer not opened yet (`unseen`).
 */
export function chatMark(
  item: MarkItem,
  live: LiveFacts | null | undefined,
  unseen: boolean,
): ChatMark | null {
  const state = rowState(item, unseen);
  if (state === 'attention' || item.openInteractions > 0) return 'needsYou';
  if (state === 'working' || agentsWorking(live)) return 'working';
  if (state === 'error' || state === 'interrupted') return 'failed';
  return state === 'result' ? 'result' : null;
}

/** The strongest of several marks (a collapsed project shows its chats' strongest). */
export function strongest(marks: Iterable<ChatMark | null>): ChatMark | null {
  let best: ChatMark | null = null;
  for (const mark of marks)
    if (mark && (best === null || CHAT_MARKS.indexOf(mark) < CHAT_MARKS.indexOf(best))) best = mark;
  return best;
}

/** A mark's name, for its tooltip and the screen reader. */
export const MARK_NAME: Readonly<Record<ChatMark, MessageKey>> = {
  needsYou: 'mark.needsYou',
  working: 'mark.working',
  failed: 'mark.failed',
  result: 'mark.result',
};

/** The name of this chat's mark: a cut turn says so instead of "Failed". */
export function markName(mark: ChatMark, item: MarkItem): MessageKey {
  return mark === 'failed' && rowState(item) === 'interrupted' ? 'mark.interrupted' : MARK_NAME[mark];
}
