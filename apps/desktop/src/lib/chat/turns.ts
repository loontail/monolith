// The transcript's rows: the conversation as turns, each with
// its message, its work folded into lines, its answer and its foot. A running turn shows its texts
// and a line per stretch of work; a finished one folds everything before the answer into one line,
// but for what never folds. Opened work is rows of this list, so thousands of steps cost nothing.
// Pure: what a row shows beyond this is its component's.

import type { CardEntry } from '$lib/stores/cards.svelte';
import { countOnce } from '$lib/usage/tokens';
import type { TurnOrigin } from './events';
import type { LiveState } from './live';
import { recordOf, type CardRecord } from './records';
import {
  isAsked,
  isPage,
  isQuiet,
  stepKeys,
  stepOpens,
  stepStart,
  stepsOf,
  type Step,
  type WorkItem,
} from './steps';
import type {
  AccountMoveItem,
  ChatItem,
  FailedItem,
  HandOffItem,
  InjectedItem,
  NoticeItem,
  SubagentItem,
  TextItem,
  TurnEndItem,
  UserItem,
} from './timeline.svelte';
import type { TurnFile } from './turnFiles';

/** A text of so many characters is content, not narration: it never folds. */
export const LONG_TEXT = 800;

/**
 * The space above a row: none for the first, the steps of opened work joined and their first one
 * under its line, a block (a message, a text, a line of work) apart from the one before, and a
 * turn's first message more apart, so each exchange reads as one.
 */
export type Space = 'none' | 'joined' | 'list' | 'block' | 'turn';
export const SPACE_PX: Readonly<Record<Space, number>> = { none: 0, joined: 0, list: 8, block: 18, turn: 28 };

/** What a work line says: the work, or why the CLI began by itself. */
export type WorkWord = 'worked' | 'thought' | { origin: TurnOrigin };

/** What a finished turn took, said in its last line of work. */
export interface Spent {
  durationMs: number | null;
  tokens: number;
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

export interface RowBase {
  /** Unique in the list. */
  key: string;
  space: Space;
}

export type ViewRow = RowBase &
  (
    | { kind: 'user'; item: UserItem }
    | { kind: 'injected'; item: InjectedItem }
    /** `spent`: the turn's time and tokens, in the last line of a finished turn. */
    | {
        kind: 'work';
        members: readonly string[];
        word: WorkWord;
        open: boolean;
        opens: boolean;
        spent: Spent | null;
      }
    /** `since`: when the turn began, for its clock. */
    | {
        kind: 'live';
        members: readonly string[];
        state: LiveState;
        open: boolean;
        opens: boolean;
        since: number | null;
      }
    /**
     * A step of opened work; `at`: since the turn began. The steps stand on one line, which begins
     * at the `first` and ends at the `last`.
     */
    | {
        kind: 'step';
        step: Step;
        at: number | null;
        open: boolean;
        level: 0 | 1;
        first: boolean;
        last: boolean;
      }
    /** A text between the steps: the line runs past it unless it stands before or after them all. */
    | { kind: 'workText'; item: TextItem; first: boolean; last: boolean }
    | { kind: 'agents'; agents: readonly SubagentItem[] }
    /** `end`: the key of its turn's end. */
    | { kind: 'text'; item: TextItem; end: string | null }
    | { kind: 'withdrawn'; item: TextItem; open: boolean }
    | { kind: 'foot'; files: readonly TurnFile[]; answer: readonly TextItem[] }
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
  /** It stays unfolded for now (the view is not at the end). */
  held(key: string): boolean;
  card(requestId: string): CardEntry | undefined;
  /** An MCP server confirmed the page this card asked for. */
  confirmed(entry: CardEntry): boolean;
  live(): LiveState | null;
  /** A card waits for the user. */
  waiting(): boolean;
}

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

type Block =
  | { kind: 'work'; items: WorkItem[] }
  | { kind: 'text'; item: TextItem }
  /** What never folds, as its row. */
  | { kind: 'row'; row: ViewRow };

function blocksOf(turn: ViewTurn, f: TurnFacts): Block[] {
  const blocks: Block[] = [];
  const row = (row: ViewRow) => blocks.push({ kind: 'row', row });
  const lastQuiet = turn.items.findLast((i) => i.kind === 'tool' && isQuiet(i));
  for (const item of turn.items) {
    switch (item.kind) {
      case 'tool':
        // Its card's answer is a record; of checklist calls only the last is a step.
        if (isAsked(item) || (isQuiet(item) && item !== lastQuiet)) break;
        work(blocks, item);
        break;
      case 'thinking':
      case 'subagent':
      case 'denial':
        work(blocks, item);
        break;
      case 'text':
        if (item.retracted)
          row({ kind: 'withdrawn', key: item.key, space: 'block', item, open: f.open.has(item.key) });
        else if (item.apiError === null) {
          if (item.streaming || item.report || item.text.trim() !== '') blocks.push({ kind: 'text', item });
        } else if (turn.end?.kind !== 'failed' && !f.running)
          row({
            kind: 'line',
            key: item.key,
            space: 'block',
            line: { kind: 'error', item },
            last: false,
            asked: false,
          });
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
  }
  return blocks;
}

/** One more item of work, in the stretch that goes on. */
function work(blocks: Block[], item: WorkItem): void {
  const last = blocks.at(-1);
  if (last?.kind === 'work') last.items.push(item);
  else blocks.push({ kind: 'work', items: [item] });
}

const agentsOf = (items: readonly WorkItem[]): SubagentItem[] =>
  items.filter((i): i is SubagentItem => i.kind === 'subagent' && !isPage(i));
const alive = (agent: SubagentItem): boolean => agent.phase === 'running';

/** When the turn began, for the times of its steps. */
function startOf(turn: ViewTurn): number | null {
  const message = turn.messages[0];
  if (message) return message.ts;
  for (const item of turn.items) if ('startedAt' in item) return item.startedAt;
  return null;
}

/** What stands in a line of work: its items and the texts between them, in order. */
type Member = WorkItem | TextItem;

class Rows {
  readonly out: ViewRow[] = [];
  readonly #turn: ViewTurn;
  readonly #f: TurnFacts;
  readonly #start: number | null;

  constructor(turn: ViewTurn, f: TurnFacts) {
    this.#turn = turn;
    this.#f = f;
    this.#start = startOf(turn);
  }

  push(row: ViewRow): void {
    this.out.push(row);
  }

  text(item: TextItem): void {
    this.push({ kind: 'text', key: item.key, space: 'block', item, end: this.#turn.end?.key ?? null });
  }

  /** A line of work with, opened, its steps. `end`: the line says the turn's time and tokens. */
  line(members: readonly Member[], word: WorkWord, live: LiveState | null = null, end = false): void {
    const keys = members.map((m) => m.key);
    const steps = stepsOf(members.filter((m): m is WorkItem => m.kind !== 'text'));
    const opens = steps.length > 0 || members.some((m) => m.kind === 'text');
    const open = opens && keys.some((k) => this.#f.open.has(k));
    const base = {
      key: `work:${keys[0] ?? this.#turn.key}`,
      space: 'block',
      members: keys,
      open,
      opens,
    } as const;
    const done = end && this.#turn.end?.kind === 'turn' ? this.#turn.end : null;
    const spent = done ? { durationMs: done.durationMs, tokens: countOnce(done.usage) } : null;
    this.push(
      live
        ? { kind: 'live', state: live, since: this.#start, ...base }
        : { kind: 'work', word, spent, ...base },
    );
    if (open) this.#steps(members);
  }

  /** "Started agents", under the work that called them. */
  agents(items: readonly WorkItem[], show: boolean): void {
    const agents = agentsOf(items);
    const first = agents[0];
    if (first && (show || agents.some(alive)))
      this.push({ kind: 'agents', key: `agents:${first.key}`, space: 'block', agents });
  }

  #steps(members: readonly Member[]): void {
    const rows: ViewRow[] = [];
    let run: WorkItem[] = [];
    const flush = () => {
      for (const step of stepsOf(run)) this.#step(rows, step);
      run = [];
    };
    for (const member of members) {
      if (member.kind !== 'text') {
        run.push(member);
        continue;
      }
      flush();
      rows.push({
        kind: 'workText',
        key: `in:${member.key}`,
        space: 'joined',
        item: member,
        first: false,
        last: false,
      });
    }
    flush();
    // The line runs from the first step to the last; a text before or after them stands off it.
    const from = rows.findIndex((r) => r.kind === 'step');
    const to = rows.findLastIndex((r) => r.kind === 'step');
    rows.forEach((row, i) => {
      if (!('first' in row)) return;
      if (i === 0) row.space = 'list';
      row.first = from < 0 || i <= from;
      row.last = to < 0 || i >= to;
      this.push(row);
    });
  }

  #step(rows: ViewRow[], step: Step, level: 0 | 1 = 0): void {
    const start = stepStart(step);
    const open = this.#f.open.has(`step:${step.key}`);
    rows.push({
      kind: 'step',
      key: `step:${step.key}`,
      space: 'joined',
      step,
      at: start === null || this.#start === null ? null : Math.max(0, start - this.#start),
      open: open && stepOpens(step) !== 'agent',
      level,
      first: false,
      last: false,
    });
    if (step.kind === 'group' && open)
      for (const item of step.items) this.#step(rows, { kind: 'call', key: item.key, item }, 1);
  }
}

/**
 * A turn that runs, or that is not folded yet: every block, a line per stretch of work. A finished
 * turn's time and tokens stand in its last line, as they do folded.
 */
function unfolded(blocks: readonly Block[], rows: Rows, f: TurnFacts): void {
  const spent = f.running ? -1 : blocks.findLastIndex((b) => b.kind === 'work' && counts(b.items));
  blocks.forEach((block, i) => {
    if (block.kind === 'row') rows.push(block.row);
    else if (block.kind === 'text') rows.text(block.item);
    else {
      if (!f.running || i < blocks.length - 1) {
        if (counts(block.items)) rows.line(block.items, 'worked', null, i === spent);
      } else stretch(block.items, rows, f);
      rows.agents(block.items, f.running);
    }
  });
  const last = blocks.at(-1);
  if (!f.running || last?.kind === 'work') return;
  const live = f.live();
  if (live) rows.line([], 'worked', live);
}

/** The stretch of work that goes on. */
function stretch(items: readonly WorkItem[], rows: Rows, f: TurnFacts): void {
  const live = f.live();
  if (live) rows.line(items, 'worked', live);
  // While a card waits, what was done before it can be read.
  else if (f.waiting()) {
    const done = items.filter((i) => i.kind !== 'tool' || !(i.waiting && i.phase === 'running'));
    if (counts(done)) rows.line(done, 'worked');
  }
}

/** There is something to say about this work: more than thinking nobody can read. */
function counts(items: readonly WorkItem[]): boolean {
  return items.some((i) => i.kind !== 'thinking' || i.readable);
}

/** Where the answer starts: the last text, and those before it with only quiet steps between. */
function answerStart(blocks: readonly Block[]): { from: number; to: number } | null {
  const to = blocks.findLastIndex((b) => b.kind === 'text');
  if (to < 0) return null;
  let from = to;
  for (;;) {
    const before = blocks[from - 1];
    if (before?.kind === 'text') from -= 1;
    else if (before?.kind === 'work' && before.items.every(isQuiet) && blocks[from - 2]?.kind === 'text')
      from -= 2;
    else return { from, to };
  }
}

type Entry =
  | { kind: 'line'; members: readonly Member[]; word: WorkWord }
  | { kind: 'row'; row: ViewRow }
  | { kind: 'text'; item: TextItem }
  | { kind: 'agents'; items: readonly WorkItem[] };

/** A finished turn: what led to the answer is one line, split only by what never folds. */
function folded(turn: ViewTurn, blocks: readonly Block[], rows: Rows): void {
  const answer = answerStart(blocks);
  const entries: Entry[] = [];
  let members: Member[] = [];
  const flush = () => {
    const work = members.filter((m): m is WorkItem => m.kind !== 'text');
    if (counts(work)) {
      const thoughts = members.every((m) => m.kind === 'thinking');
      entries.push({ kind: 'line', members, word: thoughts ? 'thought' : 'worked' });
    } else for (const m of members) if (m.kind === 'text') entries.push({ kind: 'text', item: m });
    members = [];
  };
  blocks.forEach((block, i) => {
    const inAnswer = answer !== null && i >= answer.from && i <= answer.to;
    if (block.kind === 'row') {
      flush();
      entries.push(block);
    } else if (block.kind === 'work') {
      if (inAnswer) return;
      members.push(...block.items);
      if (agentsOf(block.items).some(alive)) {
        flush();
        entries.push({ kind: 'agents', items: block.items });
      }
    } else if (!inAnswer && !block.item.report && block.item.text.length < LONG_TEXT) {
      members.push(block.item);
    } else {
      // Quiet steps between the answer's texts stand in the line above it.
      if (answer !== null && i === answer.from)
        for (const b of blocks.slice(answer.from, answer.to)) if (b.kind === 'work') members.push(...b.items);
      flush();
      entries.push({ kind: 'text', item: block.item });
    }
  });
  flush();
  // The CLI began by itself: the first line says why, also without work.
  const origin = turn.messages.length === 0 ? (turn.end?.origin ?? null) : null;
  if (origin && origin.kind !== 'human') {
    const line = entries.find((e) => e.kind === 'line');
    if (line) line.word = { origin };
    else entries.unshift({ kind: 'line', members: [], word: { origin } });
  }
  // The turn's time and tokens stand in its last line.
  const last = entries.findLast((e) => e.kind === 'line');
  for (const e of entries) {
    if (e.kind === 'row') rows.push(e.row);
    else if (e.kind === 'text') rows.text(e.item);
    else if (e.kind === 'agents') rows.agents(e.items, false);
    else rows.line(e.members, e.word, null, e === last);
  }
}

/** The rows of one turn. */
export function turnRows(turn: ViewTurn, f: TurnFacts): ViewRow[] {
  const rows = new Rows(turn, f);
  turn.messages.forEach((item, i) => {
    const space = i === 0 ? 'turn' : 'block';
    rows.push(
      item.kind === 'user'
        ? { kind: 'user', key: item.key, space, item }
        : { kind: 'injected', key: item.key, space, item },
    );
  });
  const blocks = blocksOf(turn, f);
  if (f.running || f.held(turn.key)) unfolded(blocks, rows, f);
  else folded(turn, blocks, rows);
  const end = turn.end;
  if (!end) return apart(rows.out, turn);
  const asked = turn.messages.some((m) => m.kind === 'user');
  if (end.kind === 'failed')
    rows.push({
      kind: 'line',
      key: end.key,
      space: 'block',
      line: { kind: 'failed', item: end },
      last: f.last,
      asked,
    });
  else if (end.kind === 'stopped')
    rows.push({ kind: 'line', key: end.key, space: 'block', line: { kind: 'stopped' }, last: f.last, asked });
  const answer = f.last ? answerTexts(blocks) : [];
  if (end.files.length > 0 || answer.length > 0)
    rows.push({ kind: 'foot', key: `foot:${end.key}`, space: 'block', files: end.files, answer });
  return apart(rows.out, turn);
}

/** A turn the CLI began by itself has no message: its first row stands a turn apart instead. */
function apart(out: ViewRow[], turn: ViewTurn): ViewRow[] {
  const first = out[0];
  if (turn.messages.length === 0 && first?.space === 'block') out[0] = { ...first, space: 'turn' };
  return out;
}

/** The texts of the turn's answer, for Copy. */
function answerTexts(blocks: readonly Block[]): TextItem[] {
  const answer = answerStart(blocks);
  if (!answer) return [];
  return blocks
    .slice(answer.from, answer.to + 1)
    .flatMap((b) => (b.kind === 'text' && !b.item.report ? [b.item] : []));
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
    const live = input.live();
    if (live)
      out.push({
        kind: 'live',
        key: 'work:next',
        space: 'turn',
        state: live,
        members: [],
        open: false,
        opens: false,
        since: null,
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
    if (row.kind === 'step' && stepKeys(row.step).includes(key)) return row;
    if (row.kind === 'user' && row.item.itemId !== null && key === `user:${row.item.itemId}`) return row;
    if ((row.kind === 'work' || row.kind === 'live') && row.members.includes(key)) line = row;
    if (row.kind === 'agents' && row.agents.some((a) => a.key === key)) line ??= row;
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
