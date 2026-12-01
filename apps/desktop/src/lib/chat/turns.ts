// The transcript's rows: the conversation as turns, each the user's message, one line of the turn's
// work ("Worked 1m 34s · 6,000 tokens", "Working 0:58 · 2,140 tokens") and its answer under it.
// Opened, the line lists the work in order on a vertical line: each thought as its text with its
// time and tokens, each call as a step that opens in place, the texts said between them. While the
// turn runs its work is open and grows; when it ends it folds, unless the user opened it, or it
// ended while the view was away from the end (it folds once the view is there again). What never
// folds stands between lines of work: a long text, a record of what was asked, a line of what
// happened, a divider. Opened work is rows of this list, so thousands of steps cost nothing.
// Pure: what a row shows beyond this is its component's.

import type { CardEntry } from '$lib/stores/cards.svelte';
import type { TokenUsage, TurnOrigin } from './events';
import { formatTook } from './format';
import type { LiveState } from './live';
import { recordOf, type CardRecord } from './records';
import { isQuiet, isThought, stepOf, type Step } from './steps';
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

/** A text of so many characters is content, not narration: it never folds. */
export const LONG_TEXT = 800;

/**
 * The space above a row: none for the first; the steps of opened work joined, their first a little
 * under its line; the answer close under the work; air between other rows, more under the user's
 * own message, and a turn's first message more apart, so each exchange reads as one.
 */
export type Space = 'none' | 'joined' | 'list' | 'answer' | 'block' | 'reply' | 'turn';
export const SPACE_PX: Readonly<Record<Space, number>> = {
  none: 0,
  joined: 0,
  list: 4,
  answer: 12,
  block: 18,
  reply: 24,
  turn: 28,
};

/** What a finished turn took: its time and what the model wrote in it. */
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

/** A line of a turn's work. */
export interface WorkData {
  /** The key its opening is kept under (`fold:<id>`: folded while its turn ran). */
  id: string;
  /** The keys of the items it stands for. */
  members: readonly string[];
  open: boolean;
  /** It has something to open. */
  opens: boolean;
  /** Its turn runs, or ended while the view was away: it stays open unless the user folds it. */
  auto: boolean;
  /** The turn's time and tokens, in its last line once it ended. */
  spent: Spent | null;
  /** The running turn's last line: what runs, and when the turn began, for its clock. */
  live: { state: LiveState | null; since: number | null } | null;
  /** Its steps that failed, and that were denied. */
  failed: number;
  denied: number;
}

/** Where a row of opened work stands on its line, which runs from the `first` to the `last`. */
export interface OnLine {
  /** Its line of work's `id`. */
  work: string;
  /** That line is open by itself (its turn runs). */
  auto: boolean;
  first: boolean;
  last: boolean;
}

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
    | { kind: 'work'; work: WorkData }
    /** A thought on the line of opened work. */
    | { kind: 'thought'; item: ThinkingItem; at: OnLine }
    /** A step on the line: `open` shows its body, `whole` that body's long content. */
    | { kind: 'step'; step: Step; open: boolean; whole: boolean; at: OnLine }
    /** A text between the steps; `reply`: the last text of its model reply, which says its tokens. */
    | { kind: 'note'; item: TextItem; reply: boolean; at: OnLine }
    /**
     * An answer, or a long text the work stands around. `end`: the key of its turn's end. `reply`:
     * the last text of its model reply. `last`: the chat's last message, whose actions always show.
     */
    | { kind: 'text'; item: TextItem; end: string | null; reply: boolean; last: boolean }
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
  /** The turn ended while the view was away from the end: it stays open for now. */
  held?: (key: string) => boolean;
  card(requestId: string): CardEntry | undefined;
  /** An MCP server confirmed the page this card asked for. */
  confirmed(entry: CardEntry): boolean;
  live(): LiveState | null;
}

/** The key a step's opened body is kept under in the chat's opened keys. */
export const openKey = (key: string): string => `step:${key}`;
/** The key a step's "Show all" is kept under. */
export const shownKey = (key: string): string => `show:${key}`;
/** The key a line of work folded by the user while its turn ran is kept under. */
export const foldKey = (id: string): string => `fold:${id}`;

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

/** What stands on a line of work: a thought, a step, a text between them. */
type Member =
  { kind: 'thought'; item: ThinkingItem } | { kind: 'step'; step: Step } | { kind: 'note'; item: TextItem };

/** A turn in parts, in order: stretches of work, what never folds, the answer's texts. */
type Part =
  { kind: 'work'; members: Member[] } | { kind: 'row'; row: ViewRow } | { kind: 'text'; item: TextItem };

const keyOf = (m: Member): string => (m.kind === 'step' ? m.step.key : m.item.key);

/** A text that says something: not an empty block, but one that streams or holds a report. */
function answers(item: TextItem): boolean {
  return (
    item.apiError === null &&
    !item.retracted &&
    (item.streaming || item.report !== null || item.text.trim() !== '')
  );
}

/**
 * Where the answer starts: the texts at the end of the turn, with only quiet steps (a checklist),
 * empty blocks or thinking nobody reads between them. The index of the first, or the items' length
 * for none.
 */
function answerFrom(items: readonly ChatItem[]): number {
  let from = items.length;
  let text = false;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i] as ChatItem;
    if (item.kind === 'text' && answers(item)) {
      from = i;
      text = true;
    } else if (item.kind === 'text' && item.apiError === null && !item.retracted) continue;
    else if (item.kind === 'thinking' && !isThought(item)) continue;
    else if (text && item.kind === 'tool' && isQuiet(item)) continue;
    else break;
  }
  return text ? from : items.length;
}

/** The turn's parts. */
function partsOf(turn: ViewTurn, f: TurnFacts): Part[] {
  const parts: Part[] = [];
  const answer = answerFrom(turn.items);
  /** Quiet steps between the answer's texts: they stand in the work above it. */
  const quiet: Member[] = [];
  const row = (r: ViewRow) => parts.push({ kind: 'row', row: r });
  const member = (m: Member) => {
    const last = parts.at(-1);
    if (last?.kind === 'work') last.members.push(m);
    else parts.push({ kind: 'work', members: [m] });
  };
  turn.items.forEach((item, i) => {
    const inAnswer = i >= answer;
    switch (item.kind) {
      case 'thinking':
        if (isThought(item) && !inAnswer) member({ kind: 'thought', item });
        break;
      case 'tool':
      case 'subagent':
      case 'denial': {
        const step = stepOf(item);
        if (step && inAnswer) quiet.push({ kind: 'step', step });
        else if (step) member({ kind: 'step', step });
        break;
      }
      case 'text':
        if (item.retracted)
          row({ kind: 'withdrawn', key: item.key, space: 'block', item, open: f.open.has(item.key) });
        else if (item.apiError !== null) {
          if (turn.end?.kind !== 'failed' && !f.running)
            row({
              kind: 'line',
              key: item.key,
              space: 'block',
              line: { kind: 'error', item },
              last: false,
              asked: false,
            });
        } else if (!answers(item)) break;
        else if (inAnswer || item.report !== null || item.text.length >= LONG_TEXT)
          parts.push({ kind: 'text', item });
        else member({ kind: 'note', item });
        break;
      case 'card': {
        const entry = f.card(item.requestId);
        const record = entry ? recordOf(entry, f.confirmed(entry), f.running) : null;
        if (record) row({ kind: 'record', key: item.key, space: 'block', record, requestId: item.requestId });
        break;
      }
      case 'notice':
        if (item.notice === 'compacted')
          row({ kind: 'divider', key: item.key, space: 'block', divider: { kind: 'compacted' } });
        else {
          const kind = item.notice === 'restart' ? 'restart' : item.model ? 'answeredBy' : 'refusal';
          row({
            kind: 'line',
            key: item.key,
            space: 'block',
            line: { kind, item },
            last: false,
            asked: false,
          });
        }
        break;
      case 'accountMove':
        row({ kind: 'divider', key: item.key, space: 'block', divider: { kind: 'moved', item } });
        break;
      case 'handOff':
        row({ kind: 'divider', key: item.key, space: 'block', divider: { kind: 'handedOff', item } });
        break;
      default:
        break;
    }
  });
  if (quiet.length > 0) {
    const at = parts.findIndex((p) => p.kind === 'text' && p.item === turn.items[answer]);
    const before = parts[at - 1];
    if (before?.kind === 'work') before.members.push(...quiet);
    else parts.splice(at < 0 ? parts.length : at, 0, { kind: 'work', members: quiet });
  }
  return parts;
}

/** When the turn began, for its clock. */
function startOf(turn: ViewTurn): number | null {
  const message = turn.messages[0];
  if (message) return message.ts;
  for (const item of turn.items) if ('startedAt' in item) return item.startedAt;
  return null;
}

/** A step that failed, and one that was denied. */
function failedOf(step: Step): 'failed' | 'denied' | null {
  if (step.kind === 'denial' || (step.kind === 'call' && step.item.denial)) return 'denied';
  return step.item.phase === 'failed' ? 'failed' : null;
}

/** The rows of one turn. */
export function turnRows(turn: ViewTurn, f: TurnFacts): ViewRow[] {
  const out: ViewRow[] = [];
  /** The space above a row of this kind, after the row before it. */
  const space = (kind: ViewRow['kind']): Space => {
    const before = out.at(-1);
    if (!before) return 'turn';
    if (before.kind === 'user' || before.kind === 'injected' || before.kind === 'origin')
      return kind === 'user' || kind === 'injected' ? 'block' : 'reply';
    const work = before.kind === 'work' || 'at' in before;
    return kind === 'text' && work ? 'answer' : 'block';
  };
  const push = (row: ViewRow) => out.push({ ...row, space: space(row.kind) });

  for (const item of turn.messages)
    push(
      item.kind === 'user'
        ? { kind: 'user', key: item.key, space: 'turn', item }
        : { kind: 'injected', key: item.key, space: 'turn', item },
    );
  // The CLI began by itself: the first row says why.
  const origin = turn.messages.length === 0 ? (turn.end?.origin ?? null) : null;
  if (origin && origin.kind !== 'human')
    push({ kind: 'origin', key: `origin:${turn.key}`, space: 'turn', origin });

  // Of a reply's texts the last one says what the reply wrote.
  const lastOfReply = new Map<string, TextItem>();
  for (const item of turn.items)
    if (item.kind === 'text' && answers(item)) lastOfReply.set(item.messageId, item);
  const reply = (item: TextItem) => lastOfReply.get(item.messageId) === item;

  const parts = partsOf(turn, f);
  const auto = f.running || (f.held?.(turn.key) ?? false);
  const done = turn.end?.kind === 'turn' ? turn.end : null;
  const spent: Spent | null = done ? { durationMs: done.durationMs, usage: done.usage } : null;
  const says = spent !== null && (formatTook(spent.durationMs) !== '' || spent.usage.output > 0);
  /** The last line of work: where the turn's time and tokens, or what runs, are said. */
  let lastWork = parts.findLastIndex((p) => p.kind === 'work');
  /** Where the answer's texts begin. */
  let end = parts.length;
  while (end > 0 && parts[end - 1]?.kind === 'text') end--;
  // A turn with no work says its time and tokens in a line of its own before its answer; a running
  // one whose last work came before what never folds says there what runs.
  if ((f.running || says) && (lastWork < 0 || (f.running && lastWork < end - 1))) {
    parts.splice(end, 0, { kind: 'work', members: [] });
    lastWork = end;
  }

  let n = 0;
  parts.forEach((part, i) => {
    if (part.kind === 'row') push(part.row);
    else if (part.kind === 'text')
      push({
        kind: 'text',
        key: part.item.key,
        space: 'block',
        item: part.item,
        end: turn.end?.key ?? null,
        reply: reply(part.item),
        last: false,
      });
    else work(part.members, `work:${turn.key}:${n++}`, i === lastWork);
  });

  function work(members: readonly Member[], id: string, last: boolean): void {
    const opens = members.length > 0;
    const open = opens && (auto ? !f.open.has(foldKey(id)) : f.open.has(id));
    let failed = 0;
    let denied = 0;
    for (const m of members) {
      const bad = m.kind === 'step' ? failedOf(m.step) : null;
      if (bad === 'failed') failed++;
      else if (bad === 'denied') denied++;
    }
    push({
      kind: 'work',
      key: id,
      space: 'block',
      work: {
        id,
        members: members.map(keyOf),
        open,
        opens,
        auto,
        spent: last && says ? spent : null,
        live: last && f.running ? { state: f.live(), since: startOf(turn) } : null,
        failed,
        denied,
      },
    });
    if (!open) return;
    members.forEach((m, i) => {
      const at: OnLine = { work: id, auto, first: i === 0, last: i === members.length - 1 };
      const space: Space = i === 0 ? 'list' : 'joined';
      if (m.kind === 'thought') out.push({ kind: 'thought', key: m.item.key, space, item: m.item, at });
      else if (m.kind === 'note')
        out.push({ kind: 'note', key: `note:${m.item.key}`, space, item: m.item, reply: reply(m.item), at });
      else
        out.push({
          kind: 'step',
          key: m.step.key,
          space,
          step: m.step,
          open: f.open.has(openKey(m.step.key)),
          whole: f.open.has(shownKey(m.step.key)),
          at,
        });
    });
  }

  const ending = turn.end;
  if (ending && ending.kind !== 'turn') {
    const asked = turn.messages.some((m) => m.kind === 'user');
    push({
      kind: 'line',
      key: ending.key,
      space: 'block',
      line: ending.kind === 'failed' ? { kind: 'failed', item: ending } : { kind: 'stopped' },
      last: f.last,
      asked,
    });
  }
  // The chat's last answer shows its actions without the pointer on it.
  if (f.last && !f.running) {
    const at = out.findLastIndex((r) => r.kind === 'text');
    const row = out[at];
    if (row?.kind === 'text' && out.slice(at + 1).every((r) => r.kind === 'line'))
      out[at] = { ...row, last: true };
  }
  return out;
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
    const id = 'work:next';
    out.push({
      kind: 'work',
      key: id,
      space: 'turn',
      work: {
        id,
        members: [],
        open: false,
        opens: false,
        auto: true,
        spent: null,
        live: { state: input.live(), since: null },
        failed: 0,
        denied: 0,
      },
    });
  }
  const first = out[0];
  if (first && first.space !== 'none') out[0] = { ...first, space: 'none' };
  return out;
}

/**
 * The row that shows `key`: a message (`user:…`), an end (`turn:…`), a call, a card. Where its work
 * is folded that is the line; opening it shows the step.
 */
export function rowOf(rows: readonly ViewRow[], key: string): ViewRow | null {
  let line: ViewRow | null = null;
  for (const row of rows) {
    if (row.key === key || (row.kind === 'text' && row.end === key)) return row;
    if (row.kind === 'step' && row.step.item.key === key) return row;
    if ((row.kind === 'thought' || row.kind === 'note') && row.item.key === key) return row;
    if (row.kind === 'user' && row.item.itemId !== null && key === `user:${row.item.itemId}`) return row;
    if (row.kind === 'work' && row.work.members.includes(key)) line = row;
  }
  return line;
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
