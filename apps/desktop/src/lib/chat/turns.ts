// The transcript's rows: the conversation as a journal of messages, one per event and in order, as
// a chat shows its messages. A turn is the user's message, then everything the model did for it:
// each thought is a message of its own (its text, its time and tokens under it), each call a window
// of its own, each text an answer with its tokens, Copy and Fork. Nothing folds and nothing is
// grouped; a window's long content is cut inside it, with its own "Show all". Only what the
// messages do not say themselves has a line (the process starts, a retry, the context compacts,
// the model is asked and has not answered yet). Pure: what a row shows beyond this is its
// component's.

import type { CardEntry } from '$lib/stores/cards.svelte';
import type { TokenUsage, TurnOrigin } from './events';
import type { LiveState } from './live';
import { recordOf, type CardRecord } from './records';
import { isAsked, isPage, isThought, stepKeys, type Step } from './steps';
import type {
  AccountMoveItem,
  ChatItem,
  FailedItem,
  HandOffItem,
  InjectedItem,
  NoticeItem,
  TextItem,
  ThinkingItem,
  TurnEndItem,
  UserItem,
} from './timeline.svelte';

/**
 * The space above a row: none for the first, air between two messages, more under the user's own
 * message, and a turn's first message more apart, so each exchange reads as one.
 */
export type Space = 'none' | 'block' | 'reply' | 'turn';
export const SPACE_PX: Readonly<Record<Space, number>> = { none: 0, block: 18, reply: 24, turn: 28 };

/** What a finished turn took, said at its end: its time and what the model wrote in it. */
export interface Spent {
  durationMs: number | null;
  usage: TokenUsage;
}

/** A line of what happened, between messages. */
export type LineData =
  | { kind: 'failed'; item: FailedItem }
  | { kind: 'stopped' }
  | { kind: 'refusal'; item: NoticeItem }
  | { kind: 'answeredBy'; item: NoticeItem }
  | { kind: 'restart'; item: NoticeItem }
  /** The CLI's sentence about an error the turn got over. */
  | { kind: 'error'; item: TextItem };

export type DividerData =
  | { kind: 'compacted' }
  | { kind: 'moved'; item: AccountMoveItem }
  | { kind: 'handedOff'; item: HandOffItem }
  /** Under a parent's history: this chat branched from it. */
  | { kind: 'branched'; sessionId: string; title: string; exists: boolean; at: number }
  /** First of a chat that a summary of another one started. */
  | { kind: 'handedFrom'; sessionId: string; title: string; exists: boolean; at: number }
  /** A parent's history that is on its way, or could not be read. */
  | { kind: 'parent'; title: string; error: string | null };

/** A call, a page, an agent or a denied call: what a window shows. */
export type WindowStep = Exclude<Step, { kind: 'thought' } | { kind: 'group' }>;

export interface RowBase {
  /** Unique in the list. */
  key: string;
  space: Space;
}

export type ViewRow = RowBase &
  (
    | { kind: 'user'; item: UserItem }
    | { kind: 'injected'; item: InjectedItem }
    /** A turn the CLI began by itself: why, where a message of the user's would stand. */
    | { kind: 'origin'; origin: TurnOrigin }
    /** `last`: the chat's last message, whose actions always show. */
    | { kind: 'thought'; item: ThinkingItem; last: boolean }
    /**
     * An answer. `end`: the key of its turn's end. `reply`: the last text of its model reply, which
     * says that reply's exact output. `spent`: the turn ends with it, and says what the turn took.
     */
    | {
        kind: 'text';
        item: TextItem;
        end: string | null;
        reply: boolean;
        last: boolean;
        spent: Spent | null;
      }
    /** A call's window; `open`: its long content is shown whole. */
    | { kind: 'tool'; step: WindowStep; open: boolean }
    /** What runs where no message says it. `since`: when the turn began, for its clock. */
    | { kind: 'live'; state: LiveState; since: number | null }
    /** What a turn took, where it ended with no answer to say it under. */
    | { kind: 'spent'; spent: Spent }
    | { kind: 'withdrawn'; item: TextItem; open: boolean }
    | { kind: 'record'; record: CardRecord; requestId: string }
    /** `asked`: a message of the user's began its turn, which Try again sends again. */
    | { kind: 'line'; line: LineData; last: boolean; asked: boolean }
    | { kind: 'divider'; divider: DividerData }
  );

/** A turn of the transcript: what was said, what came of it, how it ended. */
export interface ViewTurn {
  key: string;
  messages: readonly (UserItem | InjectedItem)[];
  items: readonly ChatItem[];
  end: TurnEndItem | null;
}

/** What the rows of a turn need besides its items. Everything read in them is followed. */
export interface TurnFacts {
  /** It is the last of the transcript. */
  last: boolean;
  /** Its turn of the CLI goes on. */
  running: boolean;
  /** Keys of what the user opened. */
  open: { has(key: string): boolean };
  card(requestId: string): CardEntry | undefined;
  /** An MCP server confirmed the page this card asked for. */
  confirmed(entry: CardEntry): boolean;
  live(): LiveState | null;
}

/** The key a window's "Show all" is kept under in the chat's opened keys. */
export const shownKey = (key: string): string => `show:${key}`;

/** The conversation as turns: a message of the user starts one, its end or the next message ends it. */
export function splitTurns(items: readonly ChatItem[]): ViewTurn[] {
  const turns: ViewTurn[] = [];
  let messages: (UserItem | InjectedItem)[] = [];
  let rest: ChatItem[] = [];
  const close = (end: TurnEndItem | null) => {
    const first = messages[0] ?? rest[0] ?? end;
    if (first) turns.push({ key: first.key, messages, items: rest, end });
    messages = [];
    rest = [];
  };
  for (const item of items) {
    switch (item.kind) {
      case 'user':
      case 'injected':
        // Several in a row are one turn's.
        if (rest.length > 0) close(null);
        messages.push(item);
        break;
      case 'turn':
      case 'failed':
      case 'stopped':
        close(item);
        break;
      default:
        rest.push(item);
    }
  }
  close(null);
  return turns;
}

/** The window a call, a page, an agent or a denial is shown in; null for what has none. */
export function windowStep(item: ChatItem): WindowStep | null {
  switch (item.kind) {
    case 'tool':
      // Its card's answer is a record.
      return isAsked(item) ? null : { kind: 'call', key: item.key, item };
    case 'subagent':
      return { kind: isPage(item) ? 'page' : 'agent', key: item.key, item };
    case 'denial':
      return { kind: 'denial', key: item.key, item };
    default:
      return null;
  }
}

/** The rows of one turn. */
export function turnRows(turn: ViewTurn, f: TurnFacts): ViewRow[] {
  const out: ViewRow[] = [];
  /** Under the user's message the first answer stands a little apart, after that air. */
  const space = (): ViewRow['space'] =>
    out.length === 0
      ? 'turn'
      : out.at(-1)?.kind === 'user' || out.at(-1)?.kind === 'injected'
        ? 'reply'
        : 'block';
  turn.messages.forEach((item, i) => {
    const at = i === 0 ? 'turn' : 'block';
    out.push(
      item.kind === 'user'
        ? { kind: 'user', key: item.key, space: at, item }
        : { kind: 'injected', key: item.key, space: at, item },
    );
  });
  // The CLI began by itself: the first row says why.
  const origin = turn.messages.length === 0 ? (turn.end?.origin ?? null) : null;
  if (origin && origin.kind !== 'human')
    out.push({ kind: 'origin', key: `origin:${turn.key}`, space: 'turn', origin });

  // Of a reply's texts the last one says what the reply wrote.
  const lastOfReply = new Map<string, TextItem>();
  for (const item of turn.items)
    if (item.kind === 'text' && answers(item)) lastOfReply.set(item.messageId, item);

  for (const item of turn.items) {
    switch (item.kind) {
      case 'thinking':
        if (isThought(item)) out.push({ kind: 'thought', key: item.key, space: space(), item, last: false });
        break;
      case 'tool':
      case 'subagent':
      case 'denial': {
        const step = windowStep(item);
        if (step)
          out.push({
            kind: 'tool',
            key: item.key,
            space: space(),
            step,
            open: f.open.has(shownKey(item.key)),
          });
        break;
      }
      case 'text':
        if (item.retracted)
          out.push({ kind: 'withdrawn', key: item.key, space: space(), item, open: f.open.has(item.key) });
        else if (item.apiError === null) {
          if (answers(item))
            out.push({
              kind: 'text',
              key: item.key,
              space: space(),
              item,
              end: turn.end?.key ?? null,
              reply: lastOfReply.get(item.messageId) === item,
              last: false,
              spent: null,
            });
        } else if (turn.end?.kind !== 'failed' && !f.running)
          out.push({
            kind: 'line',
            key: item.key,
            space: space(),
            line: { kind: 'error', item },
            last: false,
            asked: false,
          });
        break;
      case 'card': {
        const entry = f.card(item.requestId);
        const record = entry ? recordOf(entry, f.confirmed(entry), f.running) : null;
        if (record)
          out.push({ kind: 'record', key: item.key, space: space(), record, requestId: item.requestId });
        break;
      }
      case 'notice':
        if (item.notice === 'compacted')
          out.push({ kind: 'divider', key: item.key, space: space(), divider: { kind: 'compacted' } });
        else {
          const kind = item.notice === 'restart' ? 'restart' : item.model ? 'answeredBy' : 'refusal';
          out.push({
            kind: 'line',
            key: item.key,
            space: space(),
            line: { kind, item },
            last: false,
            asked: false,
          });
        }
        break;
      case 'accountMove':
        out.push({ kind: 'divider', key: item.key, space: space(), divider: { kind: 'moved', item } });
        break;
      case 'handOff':
        out.push({ kind: 'divider', key: item.key, space: space(), divider: { kind: 'handedOff', item } });
        break;
      default:
        break;
    }
  }

  // What runs where no message of the turn says it.
  const live = f.running ? unsaid(f.live()) : null;
  if (live)
    out.push({ kind: 'live', key: `live:${turn.key}`, space: space(), state: live, since: startOf(turn) });

  const end = turn.end;
  if (end?.kind === 'turn') {
    // The turn's time and tokens at its end: under its last answer, or a line of their own.
    const spent: Spent = { durationMs: end.durationMs, usage: end.usage };
    const lastRow = out.at(-1);
    if (lastRow?.kind === 'text') out[out.length - 1] = { ...lastRow, spent };
    else if (end.durationMs !== null || end.usage.output > 0)
      out.push({ kind: 'spent', key: `spent:${end.key}`, space: space(), spent });
  }
  if (end && end.kind !== 'turn') {
    const asked = turn.messages.some((m) => m.kind === 'user');
    out.push({
      kind: 'line',
      key: end.key,
      space: space(),
      line: end.kind === 'failed' ? { kind: 'failed', item: end } : { kind: 'stopped' },
      last: f.last,
      asked,
    });
  }
  // The chat's last message shows its actions without the pointer on it.
  if (f.last && !f.running) {
    const at = out.findLastIndex((r) => r.kind === 'text' || r.kind === 'thought');
    const row = out[at];
    const after = out.slice(at + 1);
    if (
      row &&
      (row.kind === 'text' || row.kind === 'thought') &&
      after.every((r) => r.kind === 'spent' || r.kind === 'line')
    )
      out[at] = { ...row, last: true };
  }
  return out;
}

/** What runs, unless a message says it itself: a thought that streams, a call's or a page's window. */
function unsaid(live: LiveState | null): LiveState | null {
  return live && live.kind !== 'thinking' && live.kind !== 'call' && live.kind !== 'page' ? live : null;
}

/** A text that says something: not an empty block, but one that streams or holds a report. */
function answers(item: TextItem): boolean {
  return (
    item.apiError === null &&
    !item.retracted &&
    (item.streaming || item.report !== null || item.text.trim() !== '')
  );
}

/** When the turn began, for its clock. */
function startOf(turn: ViewTurn): number | null {
  const message = turn.messages[0];
  if (message) return message.ts;
  for (const item of turn.items) if ('startedAt' in item) return item.startedAt;
  return null;
}

/** Keeps a turn's rows while nothing it was made of changed. */
export interface TurnCache {
  rows(turn: ViewTurn, last: boolean, running: boolean, make: () => ViewRow[]): readonly ViewRow[];
}

export interface ViewInput extends Omit<TurnFacts, 'last' | 'running'> {
  items: readonly ChatItem[];
  /** The last turn's turn of the CLI goes on. */
  running: boolean;
  cache?: TurnCache;
}

/** The rows of a conversation. */
export function viewRows(input: ViewInput): ViewRow[] {
  const turns = splitTurns(input.items);
  const out: ViewRow[] = [];
  turns.forEach((turn, i) => {
    const last = i === turns.length - 1;
    const running = last && input.running && turn.end === null;
    const make = () => turnRows(turn, { ...input, last, running });
    const rows = input.cache ? input.cache.rows(turn, last, running, make) : make();
    for (const row of rows) out.push(row);
  });
  // The CLI went on by itself, and nothing came of it yet.
  if (input.running && (turns.at(-1)?.end ?? null) !== null) {
    const live = unsaid(input.live());
    if (live) out.push({ kind: 'live', key: 'live:next', space: 'turn', state: live, since: null });
  }
  const first = out[0];
  if (first && first.space !== 'none') out[0] = { ...first, space: 'none' };
  return out;
}

/** The row that shows `key`: a message (`user:…`), an end (`turn:…`), a call, a card. */
export function rowOf(rows: readonly ViewRow[], key: string): ViewRow | null {
  for (const row of rows) {
    if (row.key === key || (row.kind === 'text' && row.end === key)) return row;
    if (row.kind === 'tool' && stepKeys(row.step).includes(key)) return row;
    if (row.kind === 'user' && row.item.itemId !== null && key === `user:${row.item.itemId}`) return row;
    if (row.kind === 'spent' && row.key === `spent:${key}`) return row;
  }
  return null;
}

/** The call an item runs in at the top: what stands for it in the transcript. */
export function topKey(get: (key: string) => ChatItem | undefined, key: string): string {
  let top = key;
  for (let guard = 0; guard < 32; guard++) {
    const item = get(top);
    const parent: string | null = item && 'parent' in item ? item.parent : null;
    if (parent === null) return top;
    top = parent;
  }
  return top;
}
