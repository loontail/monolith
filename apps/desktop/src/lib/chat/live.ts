// The live line: what the running turn does now, in one line where
// its last stretch of work stands. Nothing is counted in it but the seconds until a retry.

import type { Params, MessageKey } from '$lib/i18n/index.svelte';
import { callView, isPage, isQuiet, type T, type TaskSubject } from './steps';
import type { ChatItem, SubagentItem, ToolItem } from './timeline.svelte';
import { fetchTarget, verbKey } from './tools';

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

export interface LiveWords {
  word: string;
  /** What it acts on, or ''. */
  target: string;
  title: string;
}

/** `tasks`: the subject of the chat's task of an id, as its step names it ("Completing Write the test"). */
export function liveWords(
  state: LiveState,
  now: number,
  t: T,
  cwd: string | null,
  tasks?: TaskSubject,
): LiveWords {
  const say = (key: MessageKey, target = '', title = target, params?: Params): LiveWords => ({
    word: t(key, params),
    target,
    title,
  });
  switch (state.kind) {
    case 'starting':
      return say('live.starting');
    case 'retrying': {
      const left = state.at === null ? 0 : Math.ceil((state.at - now) / 1000);
      return left > 0 ? say('live.retryingIn', '', '', { seconds: left }) : say('live.retrying');
    }
    case 'compacting':
      return say('live.compacting');
    case 'call': {
      const view = callView(state.item, cwd);
      // While its input streams only an edit says what is done: it is being written.
      if (state.item.provisional)
        return ['edit', 'write'].includes(state.item.toolKind) ? say(view.verb) : say('live.working');
      const subject = view.task === undefined ? null : (tasks?.(view.task) ?? null);
      return subject ? say(view.verb, subject) : say(view.verb, view.target, view.title);
    }
    case 'page': {
      const page = fetchTarget(state.item.input);
      return say(verbKey('fetch', true), page?.host ?? '', page?.url ?? '');
    }
    case 'thinking':
      return say('live.thinking');
    case 'working':
      return say('live.working');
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
