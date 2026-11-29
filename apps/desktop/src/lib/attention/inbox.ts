// The Inbox's lists. Which chats wait for the
// user, and in which order: its rows, its number in the side bar and on the taskbar, and Ctrl+J
// count and order the same list. Which chats work: one row each in the side bar's order, with the
// agents that work for it, and what "Stop all" ends of them. Which stopped (failed, cut, stopped at
// a limit) and which finished with an answer the user has not read, the most recent first. Chats,
// not cards, and archived ones never. Pure: nothing here writes anything.

import { agentsView, subtree, treeRows, type AgentNode, type AgentsSource } from '$lib/agents/model';
import type { ChatItem } from '$lib/chat/timeline.svelte';
import { chatsByProject, lastActivity } from '$lib/chats';
import type { ProjectItem, SessionListItem } from '$lib/ipc/client';
import type { SessionId } from '$lib/runtime/types';
import { chatMark, type ChatMark, type LiveFacts } from './marks';

/** What is read of a chat's live state: its open cards and where they stand in the chat. */
export interface WaitFacts extends LiveFacts {
  readonly openCards: readonly { readonly request: { readonly id: string } }[];
  readonly timeline: { get(key: string): ChatItem | undefined };
}

/** The oldest card a chat waits with; null while none is known here. */
export function waitingCard(live: WaitFacts | null | undefined): { id: string; ts: number | null } | null {
  let oldest: { id: string; ts: number | null } | null = null;
  for (const card of live?.openCards ?? []) {
    const row = live?.timeline.get(`card:${card.request.id}`);
    const ts = row?.kind === 'card' ? row.ts : null;
    if (oldest === null || (ts !== null && (oldest.ts === null || ts < oldest.ts)))
      oldest = { id: card.request.id, ts };
  }
  return oldest;
}

/** Since when a chat waits: its oldest card, or its last event while its cards are not read. */
export function waitingSince(item: SessionListItem, live: WaitFacts | null | undefined): number {
  return waitingCard(live)?.ts ?? lastActivity(item);
}

/** The chats that need the user, the longest wait first. */
export function needsYouChats(
  chats: readonly SessionListItem[],
  live: (id: SessionId) => WaitFacts | null | undefined,
): SessionListItem[] {
  return chats
    .filter((c) => !c.session.archived && chatMark(c, live(c.session.id), false) === 'needsYou')
    .map((c) => ({ chat: c, since: waitingSince(c, live(c.session.id)) }))
    .sort((a, b) => a.since - b.since)
    .map((x) => x.chat);
}

/**
 * The chat Ctrl+J goes to: the one after `current` in the waiting order, around the end; the
 * first one when `current` does not wait; null when nothing waits.
 */
export function nextNeedsYou(
  waiting: readonly SessionListItem[],
  current: SessionId | null,
): SessionListItem | null {
  const at = waiting.findIndex((c) => c.session.id === current);
  return waiting[(at + 1) % Math.max(1, waiting.length)] ?? null;
}

/** A row of "Needs you": a chat and the card it waits with (null while its cards are not read). */
export interface NeedRow {
  readonly chat: SessionListItem;
  readonly requestId: string | null;
}

/** The rows of "Needs you": one per chat that waits, the longest wait first. */
export function needRows(
  chats: readonly SessionListItem[],
  live: (id: SessionId) => WaitFacts | null | undefined,
): NeedRow[] {
  return needsYouChats(chats, live).map((chat) => ({
    chat,
    requestId: waitingCard(live(chat.session.id))?.id ?? null,
  }));
}

/** The chats that stopped, and those that finished with an answer not read; the most recent first. */
export interface EndedChats {
  readonly stopped: readonly SessionListItem[];
  readonly unread: readonly SessionListItem[];
}

/** The Inbox's "Stopped" and "Finished, not read": by each chat's mark, archived ones aside. */
export function endedChats(
  chats: readonly SessionListItem[],
  mark: (chat: SessionListItem) => ChatMark | null,
): EndedChats {
  const listed = chats
    .filter((c) => !c.session.archived)
    .map((chat) => ({ chat, mark: mark(chat) }))
    .sort((a, b) => lastActivity(b.chat) - lastActivity(a.chat));
  const of = (m: ChatMark) => listed.filter((x) => x.mark === m).map((x) => x.chat);
  return { stopped: of('failed'), unread: of('result') };
}

/** What is read of a chat that works: its agents, and its tokens. */
export interface RunFacts extends AgentsSource {
  readonly timeline: AgentsSource['timeline'] & { readonly tokens: { readonly total: number } };
}

/** A row of "Running": a chat whose mark is working, where it is, its tokens and its agents. */
export interface RunRow {
  readonly chat: SessionListItem;
  /** Its project's name. */
  readonly project: string;
  /** The chat's tokens; null while none are known (its events are not read). */
  readonly tokens: number | null;
  /** The agents that work for it, at its top level, oldest first (their own work hangs off them). */
  readonly agents: readonly AgentNode[];
}

/**
 * The rows of "Running": one per chat whose mark is `working`, in the side bar's order (its
 * projects', then the most recent chat first). A chat that also waits for the user is under "Needs
 * you" only, and a chat whose only work is a command or a watcher does not work.
 */
export function runRows(
  chats: readonly SessionListItem[],
  projects: readonly ProjectItem[],
  live: (id: SessionId) => RunFacts | null | undefined,
): RunRow[] {
  const byProject = chatsByProject(chats);
  const names = new Map(projects.map((p) => [p.id, p.name]));
  // A chat of a project the list does not know comes last.
  const order = [...names.keys(), ...[...byProject.keys()].filter((id) => !names.has(id))];
  return order.flatMap((projectId) =>
    (byProject.get(projectId) ?? []).flatMap((chat): RunRow[] => {
      const facts = live(chat.session.id);
      if (chatMark(chat, facts, false) !== 'working') return [];
      const tokens = facts?.timeline.tokens.total ?? 0;
      return [
        {
          chat,
          project: names.get(projectId) ?? '',
          tokens: tokens > 0 ? tokens : null,
          agents: facts ? agentsView(facts).working : [],
        },
      ];
    }),
  );
}

/** What "Stop all" ends in one chat: its turn, then its agents with a task. */
export interface StopTarget {
  readonly chatId: SessionId;
  /** Its turn runs, is not stopping already, and is interrupted. */
  readonly turn: boolean;
  /** As the Agents panel lists them: each agent before what it started. */
  readonly agents: readonly AgentNode[];
  /** The order their Stops go in: what an agent started before the agent. */
  readonly taskIds: readonly string[];
}

/**
 * What "Stop all" ends: per chat its turn when one runs (`turnRuns`: and its interrupt has not gone
 * out), then every agent, workflow, MCP task and cloud session that works for it and whose Stop has
 * not gone out already. Background commands, watchers and schedules are none of it.
 */
export function stopTargets(rows: readonly RunRow[], turnRuns: (id: SessionId) => boolean): StopTarget[] {
  return rows.map((row) => {
    const agents = treeRows(row.agents)
      .map(({ node }) => node)
      .filter((node) => node.taskId !== null && !node.stopping);
    const asked = new Set(agents);
    return {
      chatId: row.chat.session.id,
      turn: turnRuns(row.chat.session.id),
      agents,
      taskIds: row.agents
        .flatMap(subtree)
        .flatMap((node) => (asked.has(node) && node.taskId !== null ? [node.taskId] : [])),
    };
  });
}
