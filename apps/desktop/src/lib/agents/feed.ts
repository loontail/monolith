// One agent's own transcript, as its view in the Agents panel draws it with the chat's rows
// (components/chat/rows/): its thoughts, its calls, the agents and pages it started and its denials
// on one line, oldest first, with its texts between them. One row a call: the chat's groups would
// fold away what it read. The CLI sends a subagent's messages whole, never streamed: its thinking
// has no time of its own ("Thought"), and one without text (thinking summaries off) only says that
// it thought, once where several follow. The text that is its report is the view's answer, not a
// text between its steps. Pure: the view draws it, nothing here writes anything.

import { isAsked, isPage, isQuiet, type Step } from '$lib/chat/steps';
import type { ChatItem, TextItem } from '$lib/chat/timeline.svelte';

/** The feed shows its newest so many rows, then "Show earlier". */
export const FEED_MAX = 100;

export type FeedEntry =
  | { kind: 'step'; key: string; step: Step }
  /** A text of the agent's between its steps. */
  | { kind: 'text'; key: string; item: TextItem };

/** An entry on the line, which begins at the first step's sign and ends at the last's. */
export type FeedRow = FeedEntry & { first: boolean; last: boolean };

export interface AgentFeed {
  entries: FeedEntry[];
  /** Its own text that is its report: drawn as its answer, after the feed. */
  answer: TextItem | null;
}

const flat = (text: string) => text.replace(/\s+/gu, ' ').trim();

/** What an agent did, from its call's children in the chat; `report` is the answer it ended with. */
export function agentFeed(items: readonly ChatItem[], report: string | null): AgentFeed {
  const entries: FeedEntry[] = [];
  // Of the checklist's calls only the last says something.
  const lastQuiet = items.findLast((i) => i.kind === 'tool' && isQuiet(i));
  for (const item of items) {
    switch (item.kind) {
      case 'thinking': {
        const before = entries.at(-1);
        if (before?.kind === 'step' && before.step.kind === 'thought') {
          // Thoughts in a row: those without text are one.
          if (!item.readable) break;
          if (!before.step.item.readable) entries.pop();
        }
        entries.push({ kind: 'step', key: item.key, step: { kind: 'thought', key: item.key, item } });
        break;
      }
      case 'tool':
        // Its card's answer stands in the chat; of the checklist's calls the last is a step.
        if (isAsked(item) || (isQuiet(item) && item !== lastQuiet)) break;
        entries.push({ kind: 'step', key: item.key, step: { kind: 'call', key: item.key, item } });
        break;
      case 'subagent':
        entries.push({
          kind: 'step',
          key: item.key,
          step: { kind: isPage(item) ? 'page' : 'agent', key: item.key, item },
        });
        break;
      case 'denial':
        entries.push({ kind: 'step', key: item.key, step: { kind: 'denial', key: item.key, item } });
        break;
      case 'text':
        // A withdrawn block, the CLI's sentence about an error, an empty one: nothing it said.
        if (item.retracted || item.apiError !== null || item.text.trim() === '') break;
        entries.push({ kind: 'text', key: item.key, item });
        break;
      default:
        break;
    }
  }
  // Its last text, after its last step, is the report it handed back.
  const last = entries.at(-1);
  const answer =
    report !== null && last?.kind === 'text' && flat(last.item.text) === flat(report) ? last.item : null;
  if (answer) entries.pop();
  return { entries, answer };
}

/** The entries with their place on the line: a text before or after every step stands off it. */
export function onRail(entries: readonly FeedEntry[]): FeedRow[] {
  const from = entries.findIndex((e) => e.kind === 'step');
  const to = entries.findLastIndex((e) => e.kind === 'step');
  return entries.map((entry, i) => ({ ...entry, first: from < 0 || i <= from, last: to < 0 || i >= to }));
}

/** A step of the feed runs now: a call, an agent or a page it started, or waits for the user. */
export function feedRuns(entries: readonly FeedEntry[]): boolean {
  return entries.some((e) => {
    if (e.kind !== 'step') return false;
    const step = e.step;
    if (step.kind === 'thought') return step.item.streaming;
    if (step.kind === 'denial' || step.kind === 'group') return false;
    return step.item.phase === 'running';
  });
}
