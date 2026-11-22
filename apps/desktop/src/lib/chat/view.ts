// What the chat view shows below the conversation (docs/design/chat-structured.md 5
// "States"), and the height a row is assumed to have before it was measured.

import type { ChatState } from './events';
import type { ChatItem, ChatRow, RowSpace } from './timeline.svelte';

export type TailKind = 'starting' | 'working' | 'error' | 'exited' | 'refusal' | 'empty';

export type ListRow = ChatRow | { kind: 'tail'; key: string; tail: TailKind; space: RowSpace };

export interface TailFacts {
  state: ChatState | null;
  running: boolean;
  /** A send or retry was refused. */
  refused: boolean;
  /** A turn is open (a message was sent and no footer came yet). */
  turnOpen: boolean;
  /** The last top-level item, to tell whether something already shows progress. */
  last: ChatItem | undefined;
  /** The chat has no items at all. */
  empty: boolean;
  /** A stored terminal chat: nothing resumes it. */
  readOnly?: boolean;
}

/** Whether the last item already shows that work goes on (streaming text, a running tool). */
function showsProgress(item: ChatItem | undefined): boolean {
  if (!item) return false;
  switch (item.kind) {
    case 'text':
    case 'thinking':
      return item.streaming;
    case 'tool':
    case 'subagent':
      return item.phase === 'running';
    case 'card':
      return true;
    default:
      return false;
  }
}

/** At most one row: the state that is not visible from the conversation itself. */
export function tailRow(f: TailFacts): ListRow | null {
  const compact = f.last?.kind === 'tool' || f.last?.kind === 'thinking' || f.last?.kind === 'subagent';
  const row = (tail: TailKind): ListRow => ({
    kind: 'tail',
    key: `tail:${tail}`,
    tail,
    space: f.empty ? 'none' : (tail === 'working' || tail === 'starting') && compact ? 'tight' : 'block',
  });
  if (f.refused) return row('refusal');
  if (f.state === 'error') return row('error');
  if (f.state === 'starting') return row('starting');
  if (f.running && (f.state === 'working' || f.turnOpen) && f.state !== 'needsYou' && !showsProgress(f.last))
    return row('working');
  if (f.readOnly) return null;
  if (f.empty) return row('empty');
  if (!f.running && !f.turnOpen) return row('exited');
  return null;
}

const SPACE_PX: Readonly<Record<RowSpace, number>> = { none: 0, tight: 2, block: 16, lead: 24, turn: 40 };

export function spacePx(space: RowSpace): number {
  return SPACE_PX[space];
}

/** A first guess of a row's height; the list measures it once it is shown. */
export function estimateRow(row: ListRow): number {
  const space = SPACE_PX[row.space];
  if (row.kind === 'group') return space + 32;
  if (row.kind === 'tail') return space + (row.tail === 'error' || row.tail === 'refusal' ? 120 : 32);
  const item = row.item;
  switch (item.kind) {
    case 'user':
      return space + 46 + Math.ceil(item.text.length / 70) * 23 + (item.attachments.length ? 80 : 0);
    case 'text': {
      const lines = item.text.split('\n').length;
      return space + Math.max(24, Math.ceil(item.text.length / 92) * 24 + lines * 6);
    }
    case 'thinking':
    case 'tool':
    case 'notice':
    case 'turn':
      return space + 32;
    case 'subagent':
      return space + 44;
    case 'card':
      return space + 240;
    case 'failed':
      return space + 64;
    default:
      return space + 32;
  }
}
