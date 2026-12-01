// One agent's own transcript, as its view in the Agents panel draws it with the chat's messages
// (components/chat/rows/): each thought a message, each call, agent or page it started and each
// denial a window, each text an answer, in the order they came. The view shows them newest first.
// The CLI sends a subagent's messages whole, never streamed: a thought has no time of its own, and
// one without text (thinking summaries off) only says that it thought, once where several follow.
// The text that is its report is the newest message, its answer. Pure: the view draws it, nothing
// here writes anything.

import { isAsked } from '$lib/chat/steps';
import type { ChatItem, TextItem, ThinkingItem } from '$lib/chat/timeline.svelte';
import { windowStep, type WindowStep } from '$lib/chat/turns';

/** The feed shows its newest so many messages, then "Show N older messages". */
export const FEED_MAX = 100;

export type FeedEntry =
  | { kind: 'thought'; key: string; item: ThinkingItem }
  | { kind: 'text'; key: string; item: TextItem }
  | { kind: 'window'; key: string; step: WindowStep };

export interface AgentFeed {
  /** Oldest first. */
  entries: FeedEntry[];
  /** Its own text that is its report, the last of the entries; null when none is. */
  answer: TextItem | null;
}

const flat = (text: string) => text.replace(/\s+/gu, ' ').trim();

/** What an agent did, from its call's children in the chat; `report` is the answer it ended with. */
export function agentFeed(items: readonly ChatItem[], report: string | null): AgentFeed {
  const entries: FeedEntry[] = [];
  for (const item of items) {
    switch (item.kind) {
      case 'thinking': {
        const before = entries.at(-1);
        if (before?.kind === 'thought') {
          // Thoughts in a row: those without text are one.
          if (!item.readable) break;
          if (!before.item.readable) entries.pop();
        }
        entries.push({ kind: 'thought', key: item.key, item });
        break;
      }
      case 'tool':
      case 'subagent':
      case 'denial': {
        // Its card's answer stands in the chat.
        if (item.kind === 'tool' && isAsked(item)) break;
        const step = windowStep(item);
        if (step) entries.push({ kind: 'window', key: item.key, step });
        break;
      }
      case 'text':
        // A withdrawn block, the CLI's sentence about an error, an empty one: nothing it said.
        if (item.retracted || item.apiError !== null || item.text.trim() === '') break;
        entries.push({ kind: 'text', key: item.key, item });
        break;
      default:
        break;
    }
  }
  // Its last text, after its last call, is the report it handed back.
  const last = entries.at(-1);
  const answer =
    report !== null && last?.kind === 'text' && flat(last.item.text) === flat(report) ? last.item : null;
  return { entries, answer };
}

/** Something of the feed runs now: a call, an agent or a page it started, or waits for the user. */
export function feedRuns(entries: readonly FeedEntry[]): boolean {
  return entries.some((e) => {
    if (e.kind === 'thought') return e.item.streaming;
    if (e.kind !== 'window' || e.step.kind === 'denial') return false;
    return e.step.item.phase === 'running';
  });
}
