// The live line: what the running turn does now, in one line where
// its last stretch of work stands. Nothing is counted in it but the seconds until a retry.

import { isPage, isQuiet, type T } from './steps';
import type { ChatItem, SubagentItem, ToolItem } from './timeline.svelte';

export type LiveState =
  | { kind: 'starting' }
  /** `at`: when the next attempt goes out. */
  | { kind: 'retrying'; at: number | null }
  | { kind: 'compacting' }
  | { kind: 'call'; item: ToolItem }
  | { kind: 'page'; item: SubagentItem }
  | { kind: 'thinking' }
  | { kind: 'working' };

export interface LiveFacts {
  /** The process starts. */
  starting: boolean;
  retrying: { at?: number | null } | null;
  compacting: boolean;
  /** A card waits for the user. */
  waiting: boolean;
  /** The items of the running view turn. */
  items: readonly ChatItem[];
}

const running = (item: ChatItem): item is ToolItem =>
  item.kind === 'tool' && item.phase === 'running' && !item.waiting;

/** What the model does in the turn that runs; null where something else says it (or waits). */
export function liveState(f: LiveFacts): LiveState | null {
  if (f.waiting) return null;
  if (f.starting) return { kind: 'starting' };
  if (f.retrying) return { kind: 'retrying', at: f.retrying.at ?? null };
  if (f.compacting) return { kind: 'compacting' };
  const agents = f.items.some((i) => i.kind === 'subagent' && !isPage(i) && i.phase === 'running');
  // A checklist beside the agents is no work of its own (quiet steps).
  const call = f.items.findLast((i) => running(i) && !(agents && isQuiet(i)));
  if (call?.kind === 'tool') return { kind: 'call', item: call };
  const page = f.items.findLast(
    (i): i is SubagentItem => i.kind === 'subagent' && isPage(i) && i.phase === 'running',
  );
  if (page) return { kind: 'page', item: page };
  const last = f.items.at(-1);
  // The text says it itself.
  if (last?.kind === 'text' && last.streaming) return null;
  if (last?.kind === 'thinking' && last.streaming) return { kind: 'thinking' };
  // "Started agents" stands for agents alone, whatever came after them.
  return agents ? null : { kind: 'working' };
}

/**
 * The work line's word while the turn runs: a start, a retry ("Retrying in 9s") or a compaction says
 * itself; anything else is Working, the step that runs stands in the opened work.
 */
export function liveWord(state: LiveState | null, now: number, t: T): string {
  switch (state?.kind) {
    case 'starting':
      return t('live.starting');
    case 'retrying': {
      const left = state.at === null ? 0 : Math.ceil((state.at - now) / 1000);
      return left > 0 ? t('live.retryingIn', { seconds: left }) : t('live.retrying');
    }
    case 'compacting':
      return t('live.compacting');
    default:
      return t('live.working');
  }
}

/** "Run in background" shows once a foreground command or agent ran this long. */
export const RUN_IN_BACKGROUND_AFTER_MS = 2_000;

/** The calls the CLI can move to the background. */
export const MOVABLE_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell']);

/** The main thread's command or agent that can be moved to the background, the latest. */
export function movable(items: readonly ChatItem[]): ToolItem | SubagentItem | null {
  const found = items.findLast(
    (i) =>
      (running(i) && MOVABLE_TOOLS.has(i.name) && !i.provisional) ||
      (i.kind === 'subagent' && !isPage(i) && i.phase === 'running' && !i.background),
  );
  return found?.kind === 'tool' || found?.kind === 'subagent' ? found : null;
}

/** Whether "Run in background" applies to a running call now. */
export function canMoveToBackground(since: number, now: number): boolean {
  return now - since >= RUN_IN_BACKGROUND_AFTER_MS;
}
