// A chat's conversation built from its events (docs/design/chat-structured.md 2, 5): user
// messages, text and thinking blocks, tool calls, subagents with their own rows, cards,
// turn footers. Structure changes (a new item) publish a new list once per batch; streamed
// text lands in its item's own state once per animation frame, so only that item's view
// updates while a block streams. Markdown is parsed lazily, by the view that shows the
// item, and each complete block only once.

import type { Block } from '$lib/markdown';
import type { Value } from '$lib/ipc/client';
import type { EditDiff } from '$lib/cards/diff';
import type {
  AnswerReport,
  ChatEvent,
  ContextReport,
  Denial,
  MessageAttachment,
  StructuredResult,
  TaskEndStatus,
  Todo,
  TokenUsage,
  ToolKind,
  ToolResult,
  TurnOrigin,
} from './events';
import { todosOf } from './events';
import { ChatTokens, type AgentStand } from '$lib/usage/chatTokens.svelte';
import type { ModelUsage } from '$lib/usage/tokens';
import { goalAfter } from './lifecycle';
import { MarkdownStream } from './markdownStream';
import { groupKind, toolDiffs, totalCounts, type ToolPhase } from './tools';

/** Runs a flush later: one animation frame in the app, by hand in tests. */
export type Schedule = (run: () => void) => void;

const defaultSchedule: Schedule = (run) => {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => run());
  else queueMicrotask(run);
};

export interface AttachmentView extends MessageAttachment {
  /** A local preview (`blob:` or `data:` address) of an image the user attached here. */
  url: string | null;
}

export class UserItem {
  readonly kind = 'user';
  readonly key: string;
  readonly ts: number;
  readonly text: string;
  readonly attachments: AttachmentView[];
  /** Shown before the runtime confirmed it (the `userPrompt` event). */
  pending = $state(false);
  /** The runtime reported that the line could not be written (`inputNotSent`). */
  notSent = $state(false);
  /** Stop dropped it before its turn (`messagesCancelled`, BT-09). */
  cancelled = $state(false);
  /** Take back or Send now is on its way for it (W3-08): its buttons wait. */
  withdrawing = $state<'takeBack' | 'sendNow' | null>(null);
  itemId: string | null = null;

  constructor(key: string, ts: number, text: string, attachments: AttachmentView[], pending: boolean) {
    this.key = key;
    this.ts = ts;
    this.text = text;
    this.attachments = attachments;
    this.pending = pending;
  }
}

/** Shared by text and thinking: text that streams, then completes. */
abstract class StreamedItem {
  readonly key: string;
  readonly parent: string | null;
  /** When it began (a thinking block's exact start replaces the guess, CU-09). */
  startedAt = $state(0);
  text = $state('');
  streaming = $state(true);
  /**
   * The CLI withdrew it (P13): the refused answer a fallback model replaced
   * (`refusalFallback`), or a block a later one superseded.
   */
  retracted = $state<'refusalFallback' | 'superseded' | null>(null);

  constructor(key: string, parent: string | null, startedAt: number) {
    this.key = key;
    this.parent = parent;
    this.startedAt = startedAt;
  }
}

export class TextItem extends StreamedItem {
  readonly kind = 'text';
  /** An interrupt cut the block: its text is what streamed until then. */
  interrupted = $state(false);
  /** The structured copy of a typed `/context` or `/usage` answer: shown as a table. */
  report = $state.raw<AnswerReport | null>(null);
  #md = new MarkdownStream();
  #finished: string | null = null;
  #final: Block[] = [];

  /** The markdown blocks, parsed on first read by a view (lazy), complete blocks once. */
  readonly blocks: Block[] = $derived.by(() => {
    const text = this.text;
    if (this.streaming) return this.#md.update(text);
    if (this.#finished !== text) {
      this.#final = this.#md.finish(text);
      this.#finished = text;
    }
    return this.#final;
  });
}

export class ThinkingItem extends StreamedItem {
  readonly kind = 'thinking';
  redacted = $state(false);
  endedAt = $state<number | null>(null);
  /** The CLI's token estimate for the block (live), or null when it reported none. */
  tokens = $state<number | null>(null);
}

export class ToolItem {
  readonly kind = 'tool';
  readonly key: string;
  readonly parent: string | null;
  name = $state('');
  toolKind = $state<ToolKind>('other');
  input = $state.raw<Value>(null);
  mcpServer = $state<string | null>(null);
  startedAt = $state(0);
  phase = $state<ToolPhase>('running');
  result = $state.raw<ToolResult | null>(null);
  error = $state<string | null>(null);
  durationMs = $state<number | null>(null);
  /**
   * Its input still streams (E3): the row reads "Writing <name>… 12 KB" until
   * `toolCallStarted` brings the input.
   */
  provisional = $state(false);
  /** Bytes of the streaming input so far. */
  inputBytes = $state(0);
  /** A card asks about it (E8): "Waiting for approval" instead of "Running". */
  waiting = $state(false);
  /** The CLI denied it without asking (`permission_denied`, W2-05). */
  denial = $state.raw<Denial | null>(null);
  /**
   * Rows that ran inside it (a forked Skill's text and calls, G19): they attach here and
   * never replace the row.
   */
  children = $state.raw<ChatItem[]>([]);
  readonly list: ChatItem[] = [];
  /** Tool calls inside it, nested ones included. */
  toolCount = $state(0);
  /** The chat's turn it was called in, 0 for the first (W4-03's review queue). */
  turn = 0;
  #diffs: EditDiff[] | null | undefined;

  constructor(
    key: string,
    name: string,
    kind: ToolKind,
    input: Value,
    parent: string | null,
    mcpServer: string | null,
    startedAt: number,
  ) {
    this.key = key;
    this.name = name;
    this.toolKind = kind;
    this.input = input;
    this.parent = parent;
    this.mcpServer = mcpServer;
    this.startedAt = startedAt;
  }

  /** The call's input is complete (`toolCallStarted` after a provisional row). */
  complete(name: string, kind: ToolKind, input: Value, mcpServer: string | null, ts: number): void {
    this.name = name;
    this.toolKind = kind;
    this.input = input;
    this.mcpServer = mcpServer;
    this.startedAt = ts;
    this.provisional = false;
    this.#diffs = undefined;
  }

  /** The proposed edit as diffs (edits and writes), computed once when first shown. */
  get diffs(): EditDiff[] | null {
    if (this.#diffs === undefined)
      this.#diffs = toolDiffs({ name: this.name, kind: this.toolKind, input: this.input });
    return this.#diffs;
  }
}

export class SubagentItem {
  readonly kind = 'subagent';
  readonly key: string;
  readonly parent: string | null;
  readonly startedAt: number;
  agentType = $state('');
  description = $state('');
  input = $state.raw<Value>(null);
  phase = $state<ToolPhase>('running');
  result = $state.raw<ToolResult | null>(null);
  error = $state<string | null>(null);
  /** Tool calls inside it, nested ones included (the live count). */
  toolCount = $state(0);
  children = $state.raw<ChatItem[]>([]);
  readonly list: ChatItem[] = [];
  /**
   * Launched in the background (`async_launched`, `remote_launched`): it runs on after its
   * call returned and the turn ended, until its task ends (CU-05 = BT-13).
   */
  background = $state(false);
  /** Its task id (the agent id), which a task's end may name instead of the call. */
  taskId: string | null = null;
  /**
   * What its background launch said besides the placeholder text (its model, its id): the
   * call's structured result, when the call only launched it.
   */
  launch = $state.raw<StructuredResult | null>(null);
  /** How its background task ended; null while it runs (or when it never had one). */
  taskStatus = $state<TaskEndStatus | null>(null);
  /** What its task's end said: the CLI's line about it, or the agent's own answer. */
  summary = $state<string | null>(null);
  /** The summary is the agent's own answer (Markdown). */
  report = $state(false);

  constructor(key: string, parent: string | null, startedAt: number) {
    this.key = key;
    this.parent = parent;
    this.startedAt = startedAt;
  }

  /** It runs in the background now (the turn's end does not settle it). */
  get backgrounded(): boolean {
    return this.background && this.taskStatus === null && this.phase === 'running';
  }
}

export class CardItem {
  readonly kind = 'card';
  readonly key: string;
  readonly requestId: string;
  readonly ts: number;
  constructor(requestId: string, ts: number) {
    this.key = `card:${requestId}`;
    this.requestId = requestId;
    this.ts = ts;
  }
}

export class TurnItem {
  readonly kind = 'turn';
  readonly key: string;
  /** Which turn of its timeline it ends, 0 for the first (W4-03's review queue). */
  turn = 0;
  /** The timeline it belongs to: a branch also shows its parents' turns. */
  owner: ChatTimeline | null = null;
  constructor(
    key: string,
    readonly durationMs: number | null,
    readonly numTurns: number | null,
    readonly costUsd: number | null,
    readonly usage: TokenUsage,
    readonly contextTokens: number | null,
    /** The text of the turn's answer, for Copy. */
    readonly answer: string,
    /** What started the turn, when the CLI said (W3-01a labels the CLI's own turns). */
    readonly origin: TurnOrigin | null = null,
  ) {
    this.key = key;
  }
}

export class FailedItem {
  readonly kind = 'failed';
  constructor(
    readonly key: string,
    readonly subtype: string,
    readonly message: string,
    /** The process refused to start: why, when it is known (F14). */
    readonly start: { reason: string | null } | null = null,
  ) {}
}

export type NoticeKind =
  | 'compacting'
  | 'compacted'
  | 'interrupted'
  | 'notification'
  | 'refusal'
  /** A runtime warning (BT-05): one row per code and process, repeats counted on it. */
  | 'warning'
  /** Auto mode's classifier-charges notice, once per chat (ux-patterns 3 item 1). */
  | 'classifier';

export class NoticeItem {
  readonly kind = 'notice';
  /** How often it came (warnings: the same code again in the same process). */
  count = $state(1);
  constructor(
    readonly key: string,
    readonly notice: NoticeKind,
    /** The text of a notification, a refusal notice or a warning. */
    readonly text: string = '',
    readonly level: 'info' | 'notice' | 'warning' = 'info',
    /** A warning's code. */
    readonly code: string | null = null,
  ) {}
}

/** A call the CLI denied without asking, when no row of the call is shown (W2-05). */
export class DenialItem {
  readonly kind = 'denial';
  constructor(
    readonly key: string,
    readonly toolName: string,
    readonly denial: Denial,
  ) {}
}

export type ChatItem =
  | UserItem
  | TextItem
  | ThinkingItem
  | ToolItem
  | SubagentItem
  | CardItem
  | TurnItem
  | FailedItem
  | NoticeItem
  | DenialItem;

/** The latest ExitPlanMode plan of a chat (the Plan tab, brief 8.1). */
export interface PlanDoc {
  text: string;
  ts: number;
  /** The ExitPlanMode call, when the plan came with one. */
  toolUseId: string | null;
  /** The plan card, when the plan came with one. */
  requestId: string | null;
}

/** The plan text of an ExitPlanMode input, or null. */
function planOf(input: Value | undefined): string | null {
  const f = input !== null && typeof input === 'object' && !Array.isArray(input) ? input : null;
  const text = f && typeof f.plan === 'string' ? f.plan : null;
  return text && text.trim() !== '' ? text : null;
}

export interface UsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** API-equivalent estimate, not what a subscription bills (brief 8.6). */
  costUsd: number | null;
  turns: number;
  durationMs: number;
  /** What the context held after the last API response (its input, cache and output). */
  contextTokens: number | null;
  /** The main model's context window, from the last turn that named it. */
  contextWindow: number | null;
  /** When `contextTokens` was reported. */
  contextAt: number | null;
}

const EMPTY_USAGE: UsageTotals = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  costUsd: null,
  turns: 0,
  durationMs: 0,
  contextTokens: null,
  contextWindow: null,
  contextAt: null,
};

export class ChatTimeline {
  /** The top-level items, in order (a new array on every structure change). */
  items = $state.raw<ChatItem[]>([]);
  /** The latest todo list (TodoWrite). */
  todos = $state.raw<Todo[]>([]);
  usage = $state.raw<UsageTotals>(EMPTY_USAGE);
  /** What the conversation used, by model, the running turn and its agents included. */
  readonly tokens = new ChatTokens();
  /** The latest context breakdown an open Usage view asked for (D1), with its time. */
  contextReport = $state.raw<{ report: ContextReport; at: number } | null>(null);
  /** Finished edits and writes, oldest first (the Changes panel). */
  edits = $state.raw<ToolItem[]>([]);
  /** The latest plan Claude asked to approve; it stays after the answer (the Plan tab). */
  plan = $state.raw<PlanDoc | null>(null);
  /** A turn is in progress since the last user message (for the Working row). */
  turnOpen = $state(false);
  /** When the open turn began (its user message), for the Working row's timer. */
  turnStartedAt = $state<number | null>(null);
  /** Output tokens of the open turn so far (live `outputProgress`, all its API calls). */
  turnOutput = $state(0);
  /**
   * Messages sent while a turn ran: shown after the conversation until that turn ends, so
   * the turn's own text keeps streaming above them (CU-06).
   */
  queued = $state.raw<UserItem[]>([]);
  /**
   * The session goal the user set with a typed `/goal <condition>` (W3-08's goal chip),
   * until `/goal clear` (or an alias) or `/clear`; null without one.
   */
  goal = $state<string | null>(null);

  readonly #schedule: Schedule;
  // Indexes and buffers, not state: views read the published lists and the items' fields.
  /* eslint-disable svelte/prefer-svelte-reactivity */
  readonly #root: ChatItem[] = [];
  readonly #byKey = new Map<string, ChatItem>();
  readonly #byItemId = new Map<string, UserItem>();
  /** Background subagents by their task id (a task's end may name only that). */
  readonly #byTask = new Map<string, SubagentItem>();
  /** The background task a call started, and the tasks the CLI lists now (`#stand`). */
  readonly #taskOf = new Map<string, string>();
  #live: readonly string[] = [];
  readonly #dirty = new Set<SubagentItem | ToolItem | null>();
  /** The call each open card asks about (`payload.toolUseId`), by request id (E8). */
  readonly #cardTool = new Map<string, string>();
  /** Calls a card asks about before their row came. */
  readonly #waitingFor = new Set<string>();
  /** This process's warning rows by code: a repeat counts on the first (BT-05). */
  readonly #warned = new Map<string, NoticeItem>();
  /** Notices shown once per chat, by code (the classifier-charges notice). */
  readonly #once = new Set<string>();
  readonly #pending = new Map<StreamedItem, string>();
  /** The latest output count per API response of the open turn. */
  readonly #output = new Map<string, number>();
  /* eslint-enable svelte/prefer-svelte-reactivity */
  readonly #queued: UserItem[] = [];
  #queuedDirty = false;
  #flushQueued = false;
  #lastTs = 0;
  /** The time of the main conversation's last visible step (thinking is timed from it). */
  #lastStep = 0;
  #local = 0;
  /** Text items of the current turn, for the footer's Copy. */
  #turnText: TextItem[] = [];
  /** Turns that ended so far. */
  #turns = 0;
  /** The text shown last per notification key (a repeat is not shown again). */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #noticed = new Map<string, string>();

  constructor(schedule: Schedule = defaultSchedule) {
    this.#schedule = schedule;
  }

  /** Applies a batch of events; the item lists are published once at the end. */
  apply(events: readonly ChatEvent[]): void {
    for (const event of events) this.#apply(event);
    this.#publish();
  }

  /** Streamed text now (the frame callback; tests call it by hand). */
  flush(): void {
    this.#flushQueued = false;
    for (const [item, text] of this.#pending) if (item.streaming) item.text += text;
    this.#pending.clear();
  }

  /**
   * The user's message, shown at once; the `userPrompt` event confirms it later. Sent while
   * a turn runs (`queued`), it waits after the conversation until that turn ends.
   */
  addLocal(text: string, attachments: AttachmentView[], ts = Date.now(), queued = false): UserItem {
    const item = new UserItem(`local:${++this.#local}`, ts, text, attachments, true);
    if (queued && this.turnOpen) {
      this.#queued.push(item);
      this.#queuedDirty = true;
    } else {
      this.#append(null, item);
      this.#beginTurn(ts);
    }
    this.#publish();
    return item;
  }

  /**
   * The runtime took the message and named its `userPrompt` (`session_send`'s item id): the
   * bubble is confirmed by that id from now on, never by its text (W2-07a). When the event
   * came first and confirmed another bubble with that id, this one was a duplicate.
   */
  bindLocal(item: UserItem, itemId: string): void {
    if (item.itemId === itemId) return;
    const known = this.#byItemId.get(itemId);
    if (known && known !== item) {
      if (item.pending) this.#drop(item);
      return;
    }
    if (item.itemId === null) {
      item.itemId = itemId;
      this.#byItemId.set(itemId, item);
    }
  }

  /** A duplicate bubble goes away; the turn it is part of stays as it is. */
  #drop(item: UserItem): void {
    const q = this.#queued.indexOf(item);
    if (q >= 0) {
      this.#queued.splice(q, 1);
      this.#queuedDirty = true;
    } else {
      const i = this.#root.indexOf(item);
      if (i < 0) return;
      this.#root.splice(i, 1);
      this.#byKey.delete(item.key);
      this.#dirty.add(null);
    }
    this.#publish();
  }

  /** A message the user took back (or sent now): its bubble goes, the turn stays. */
  #withdraw(item: UserItem): void {
    if (item.itemId) this.#byItemId.delete(item.itemId);
    const q = this.#queued.indexOf(item);
    if (q >= 0) {
      this.#queued.splice(q, 1);
      this.#queuedDirty = true;
      return;
    }
    const i = this.#root.indexOf(item);
    if (i < 0) return;
    this.#root.splice(i, 1);
    this.#byKey.delete(item.key);
    this.#dirty.add(null);
  }

  /** A message that could not be sent goes away again (its text returns to the draft). */
  removeLocal(item: UserItem): void {
    const q = this.#queued.indexOf(item);
    if (q >= 0) {
      this.#queued.splice(q, 1);
      this.#queuedDirty = true;
      this.#publish();
      return;
    }
    const i = this.#root.indexOf(item);
    if (i < 0) return;
    this.#root.splice(i, 1);
    this.#byKey.delete(item.key);
    this.#dirty.add(null);
    this.turnOpen = false;
    this.turnStartedAt = null;
    this.#publish();
  }

  /**
   * The replay of a chat ended (`replayDone`): without a process nothing it shows runs on
   * (streaming, tools, the open turn), and messages that waited go into the transcript.
   */
  settle(running: boolean): void {
    this.apply([
      { type: 'replayDone', running, lastSeq: 0, options: null, seq: 0, ts: this.#lastTs, itemId: null },
    ]);
  }

  get(key: string): ChatItem | undefined {
    return this.#byKey.get(key);
  }

  /**
   * The subagent a card's call runs in (orchestration G12): the call's own row, else the
   * subagent of `parentToolUseId`, else the background subagent with that agent (task) id.
   */
  subagentOf(
    toolUseId: string | null,
    parentToolUseId: string | null,
    agentId: string | null,
  ): SubagentItem | null {
    const call = toolUseId ? this.#byKey.get(toolUseId) : undefined;
    const parent = call && 'parent' in call ? call.parent : null;
    for (const key of [parent, parentToolUseId]) {
      const sub = key ? this.#byKey.get(key) : undefined;
      if (sub instanceof SubagentItem) return sub;
    }
    if (agentId) {
      const byTask = this.#byTask.get(agentId);
      if (byTask) return byTask;
      for (const item of this.#byKey.values())
        if (item instanceof SubagentItem && item.taskId === agentId) return item;
    }
    return null;
  }

  /** The user's last message (Retry sends its text again, on the click). */
  lastUserMessage(): UserItem | undefined {
    const waiting = this.#queued.at(-1);
    if (waiting) return waiting;
    for (let i = this.#root.length - 1; i >= 0; i--) {
      const item = this.#root[i];
      if (item instanceof UserItem) return item;
    }
    return undefined;
  }

  /** A turn begins with its user message: the timer and the live counter start. */
  #beginTurn(ts: number): void {
    if (!this.turnOpen || this.turnStartedAt === null) {
      this.turnStartedAt = ts;
      this.#output.clear();
      this.turnOutput = 0;
    }
    this.turnOpen = true;
    this.#lastStep = ts;
  }

  /** The turn ended: messages that waited for it join the transcript (they come next). */
  #endTurn(reported = false): void {
    // A turn the CLI started itself opens without a user message: its report counts it.
    if (reported || this.turnOpen) this.#turns += 1;
    this.turnOpen = false;
    this.turnStartedAt = null;
    if (this.#queued.length === 0) return;
    for (const item of this.#queued.splice(0)) this.#append(null, item);
    this.#queuedDirty = true;
  }

  #userPrompt(e: Extract<ChatEvent, { type: 'userPrompt' }>): void {
    const goal = goalAfter(e.text);
    if (goal !== undefined) this.goal = goal;
    // By its id first; a bubble whose send has not returned yet (no id) by its text. A bubble
    // bound to another id is never taken by text (two sends of the same words, W2-07a).
    const pendingText = (x: ChatItem) =>
      x instanceof UserItem && x.pending && x.itemId === null && x.text === e.text;
    const known = e.itemId ? this.#byItemId.get(e.itemId) : undefined;
    const local =
      known ??
      (this.#queued.find(pendingText) as UserItem | undefined) ??
      (this.#root.find(pendingText) as UserItem | undefined);
    const waiting = local !== undefined && this.#queued.includes(local);
    // Queued behind a running turn: that turn's text keeps streaming above it (CU-06).
    const queued = e.queued && this.turnOpen && (local === undefined || waiting);
    if (!queued) this.#finishStreaming();
    if (local) {
      local.pending = false;
      if (e.itemId) {
        local.itemId = e.itemId;
        this.#byItemId.set(e.itemId, local);
      }
      if (waiting && !queued) {
        // The runtime started a turn with it after all.
        this.#queued.splice(this.#queued.indexOf(local), 1);
        this.#queuedDirty = true;
        this.#append(null, local);
      }
    } else {
      const item = new UserItem(
        `user:${e.itemId ?? e.seq}`,
        e.ts,
        e.text,
        e.attachments.map((a) => ({ ...a, url: null })),
        false,
      );
      item.itemId = e.itemId;
      if (e.itemId) this.#byItemId.set(e.itemId, item);
      if (queued) {
        this.#queued.push(item);
        this.#queuedDirty = true;
      } else this.#append(null, item);
    }
    if (queued) return;
    this.#turnText = [];
    this.#beginTurn(e.ts);
  }

  #apply(e: ChatEvent): void {
    const prevTs = this.#lastTs || e.ts;
    this.#lastTs = e.ts;
    switch (e.type) {
      case 'userPrompt':
        this.#userPrompt(e);
        break;
      case 'thinkingProgress': {
        if (e.messageId !== null && e.blockIndex !== null) {
          const known = this.#byKey.get(`th:${e.messageId}:${e.blockIndex}`);
          if (known instanceof ThinkingItem) {
            if (known.streaming) known.tokens = e.estimatedTokens;
            break;
          }
          // The block began now: it shows at once, timed from here.
          const item = this.#streamed(
            'thinking',
            { messageId: e.messageId, blockIndex: e.blockIndex, parent: null, ts: e.ts },
            e.ts,
            true,
          ) as ThinkingItem;
          item.tokens = e.estimatedTokens;
          break;
        }
        const open = this.#root.findLast((x) => x instanceof ThinkingItem && x.streaming);
        if (open instanceof ThinkingItem) open.tokens = e.estimatedTokens;
        break;
      }
      case 'outputProgress': {
        this.#output.set(e.messageId, e.outputTokens);
        let sum = 0;
        for (const n of this.#output.values()) sum += n;
        this.turnOutput = sum;
        break;
      }
      case 'textDelta':
      case 'thinkingDelta': {
        if (e.delta === '') break;
        const item = this.#streamed(e.type === 'textDelta' ? 'text' : 'thinking', e, prevTs);
        if (!item.streaming) break; // the final text is in already
        this.#pending.set(item, (this.#pending.get(item) ?? '') + e.delta);
        if (!this.#flushQueued) {
          this.#flushQueued = true;
          this.#schedule(() => this.flush());
        }
        break;
      }
      case 'text':
      case 'thinking': {
        const item =
          e.type === 'text' && e.interrupted
            ? this.#interruptedText(e, prevTs)
            : this.#streamed(e.type, e, prevTs);
        this.#pending.delete(item);
        item.text = e.text;
        item.streaming = false;
        if (item instanceof TextItem && e.type === 'text' && e.interrupted) item.interrupted = true;
        if (item instanceof TextItem && e.type === 'text' && e.report) item.report = e.report;
        if (item instanceof ThinkingItem) {
          item.redacted = e.type === 'thinking' && e.redacted;
          item.endedAt = e.ts;
          // Its own start and length (partial messages on): exact, also in a replay (CU-09).
          if (e.type === 'thinking' && e.startedAt !== null && e.startedAt > 0) {
            item.startedAt = e.startedAt;
            item.endedAt = e.durationMs !== null ? e.startedAt + Math.max(0, e.durationMs) : e.ts;
          }
        }
        if (e.parent === null) this.#lastStep = e.ts;
        break;
      }
      case 'notice': {
        // Auto mode's classifier-charges notice: once per chat, whatever its processes.
        if (e.code === 'classifierCharges') {
          if (this.#once.has(e.code)) break;
          this.#once.add(e.code);
          this.#append(null, new NoticeItem(`notice:${e.seq || e.ts}`, 'classifier', e.message, 'notice'));
          break;
        }
        // The same text again under its key is no news.
        if (e.key !== null) {
          if (this.#noticed.get(e.key) === e.message) break;
          this.#noticed.set(e.key, e.message);
        }
        this.#append(null, new NoticeItem(`notice:${e.seq || e.ts}`, 'notification', e.message, e.level));
        break;
      }
      case 'refusal':
        this.#append(
          null,
          new NoticeItem(`refusal:${e.seq || e.ts}`, 'refusal', e.message, e.fallback ? 'notice' : 'warning'),
        );
        break;
      case 'cancelled':
        for (const id of e.itemIds) {
          const item = this.#byItemId.get(id);
          if (!item) continue;
          // Taken back after the CLI's receipt (W3-08): the bubble goes, also in a replay.
          if (e.reason !== null) this.#withdraw(item);
          else item.cancelled = true;
        }
        break;
      case 'started':
        // A message sent mid-turn that Claude reads now: it joins the conversation here,
        // between what came before it and what answers it (E5).
        for (const id of e.itemIds) {
          const item = this.#byItemId.get(id);
          const at = item ? this.#queued.indexOf(item) : -1;
          if (!item || at < 0) continue;
          this.#queued.splice(at, 1);
          this.#queuedDirty = true;
          this.#append(null, item);
        }
        break;
      case 'retracted':
        for (const id of e.itemIds)
          for (const key of [`t:${id}`, `th:${id}`]) {
            const item = this.#byKey.get(key);
            if (item instanceof StreamedItem) item.retracted = e.reason;
          }
        break;
      case 'cardAnswered':
        this.#lastStep = e.ts;
        this.#cardDone(e.requestId);
        break;
      case 'cardClosed':
        this.#cardDone(e.requestId);
        break;
      case 'toolInput': {
        // The call's input streams (main conversation, live only): a provisional row with
        // the bytes so far (E3). Agents, plans and questions wait for their call.
        if (e.kind === 'task' || e.kind === 'plan' || e.kind === 'question') break;
        const known = this.#byKey.get(e.toolUseId);
        if (!e.started) {
          if (known instanceof ToolItem && known.provisional) known.inputBytes = e.bytes;
          break;
        }
        if (known) break;
        this.#finishStreaming(null);
        this.#lastStep = e.ts;
        const tool = new ToolItem(e.toolUseId, e.name, e.kind, null, null, e.mcpServer, e.ts);
        tool.turn = this.#turns;
        tool.provisional = true;
        tool.inputBytes = e.bytes;
        this.#append(null, tool);
        break;
      }
      case 'denied': {
        const tool = e.toolUseId ? this.#byKey.get(e.toolUseId) : undefined;
        if (tool instanceof ToolItem) {
          tool.denial = e.denial;
          tool.waiting = false;
          break;
        }
        const key = `denied:${e.toolUseId ?? (e.seq || e.ts)}`;
        if (!this.#byKey.has(key)) this.#append(null, new DenialItem(key, e.toolName, e.denial));
        break;
      }
      case 'toolStarted': {
        const known = this.#byKey.get(e.toolUseId);
        if (known instanceof ToolItem && known.provisional && e.kind !== 'task') {
          // The streamed input is complete: the provisional row becomes the call (E3).
          known.complete(e.name, e.kind, e.input, e.mcpServer, e.ts);
          this.#lastStep = e.ts;
          this.#countTool(e.parent);
          if (this.#waitingFor.delete(e.toolUseId)) known.waiting = true;
          break;
        }
        if (known) break;
        if (e.parent === null) this.#lastStep = e.ts;
        this.#finishStreaming(e.parent);
        if (e.kind === 'task') {
          const sub = this.#subagent(e.toolUseId, e.parent, e.ts);
          sub.input = e.input;
          const f = e.input as Record<string, Value> | null;
          if (f && typeof f === 'object' && !Array.isArray(f)) {
            if (!sub.agentType && typeof f.subagent_type === 'string') sub.agentType = f.subagent_type;
            if (!sub.description && typeof f.description === 'string') sub.description = f.description;
          }
          this.#countTool(e.parent);
          break;
        }
        const tool = new ToolItem(e.toolUseId, e.name, e.kind, e.input, e.parent, e.mcpServer, e.ts);
        tool.turn = this.#turns;
        this.#append(e.parent, tool);
        this.#countTool(e.parent);
        if (this.#waitingFor.delete(e.toolUseId)) tool.waiting = true;
        if (e.kind === 'plan') {
          const text = planOf(e.input);
          if (text)
            this.plan = { text, ts: e.ts, toolUseId: e.toolUseId, requestId: this.plan?.requestId ?? null };
        }
        if (e.kind === 'todo') {
          const todos = todosOf((e.input as Record<string, Value> | null)?.todos);
          if (todos.length > 0) this.todos = todos;
        }
        break;
      }
      case 'toolFinished': {
        const item = this.#byKey.get(e.toolUseId);
        if (item && 'parent' in item && item.parent === null) this.#lastStep = e.ts;
        if (item instanceof ToolItem) {
          item.phase = 'done';
          item.waiting = false;
          item.result = e.result;
          item.durationMs = e.durationMs ?? Math.max(0, e.ts - item.startedAt);
          if (item.toolKind === 'edit' || item.toolKind === 'write') this.edits = [...this.edits, item];
        } else if (item instanceof SubagentItem) {
          if (e.background) {
            // Only launched: the result is the CLI's placeholder; the task's end closes it.
            item.background = true;
            item.launch = e.result.structured ?? null;
            item.taskId = e.background.taskId;
            if (item.taskId) this.#byTask.set(item.taskId, item);
          } else {
            item.phase = 'done';
            item.result = e.result;
          }
        }
        break;
      }
      case 'toolFailed': {
        const item = this.#byKey.get(e.toolUseId);
        if (item && 'parent' in item && item.parent === null) this.#lastStep = e.ts;
        if (item instanceof ToolItem || item instanceof SubagentItem) {
          item.phase = 'failed';
          item.error = e.error;
          if (item instanceof ToolItem) item.waiting = false;
          if (item instanceof ToolItem) item.durationMs = Math.max(0, e.ts - item.startedAt);
        }
        break;
      }
      case 'subagentStarted': {
        const sub = this.#subagent(e.toolUseId, null, e.ts);
        if (e.agentType) sub.agentType = e.agentType;
        if (e.description) sub.description = e.description;
        break;
      }
      case 'subagentStopped': {
        const sub = this.#byKey.get(e.toolUseId);
        if (sub instanceof SubagentItem && sub.phase === 'running' && !sub.background) sub.phase = 'done';
        break;
      }
      case 'subagentBackgrounded': {
        // The settle rule's input (W2-10): a subagent moved to the background (Ctrl+B) runs
        // on past its call's result and the turn's end, as a launched one does.
        const sub = this.#byKey.get(e.toolUseId);
        if (e.taskId) this.#taskOf.set(e.toolUseId, e.taskId);
        if (sub instanceof SubagentItem && sub.phase === 'running') {
          sub.background = true;
          if (e.taskId && !sub.taskId) {
            sub.taskId = e.taskId;
            this.#byTask.set(e.taskId, sub);
          }
        }
        break;
      }
      case 'taskStarted':
        if (e.background && e.toolUseId) this.#taskOf.set(e.toolUseId, e.taskId);
        break;
      case 'backgroundTasks':
        this.#live = e.tasks.map((t) => t.taskId);
        break;
      case 'taskEnded': {
        const known = e.toolUseId ? this.#byKey.get(e.toolUseId) : undefined;
        const sub = known instanceof SubagentItem ? known : e.taskId ? this.#byTask.get(e.taskId) : undefined;
        if (!sub) break;
        // The task's end is the CLI's word on it, also after a process exit settled it.
        sub.background = true;
        sub.taskStatus = e.status;
        sub.summary = e.summary || null;
        sub.report = e.report && e.summary !== '';
        sub.phase = e.status === 'failed' ? 'failed' : 'done';
        this.#settleWithin(sub, e.status === 'completed' ? 'done' : 'failed', e.ts);
        break;
      }
      case 'todos':
        this.todos = e.todos;
        break;
      case 'cardOpened': {
        const key = `card:${e.request.id}`;
        if (!this.#byKey.has(key)) this.#append(null, new CardItem(e.request.id, e.ts));
        // The call it asks about waits for the answer (E8).
        const asked = (e.request.payload as Record<string, Value> | null)?.toolUseId;
        if (typeof asked === 'string' && asked !== '') {
          this.#cardTool.set(e.request.id, asked);
          const tool = this.#byKey.get(asked);
          if (tool instanceof ToolItem) {
            if (tool.phase === 'running') tool.waiting = true;
          } else this.#waitingFor.add(asked);
        }
        if (e.request.kind.type === 'planApproval') {
          const payload = e.request.payload as Record<string, Value> | null;
          const text =
            planOf(payload?.toolInput) ?? (typeof payload?.plan === 'string' ? payload.plan : null);
          const toolUseId = typeof payload?.toolUseId === 'string' ? payload.toolUseId : null;
          if (text) this.plan = { text, ts: e.ts, toolUseId, requestId: e.request.id };
        }
        break;
      }
      case 'turnCompleted': {
        this.flush();
        this.#finishStreaming();
        this.#settleRunning('done', true);
        const answer = this.#turnText
          .filter((t) => t.retracted === null)
          .map((t) => t.text)
          .join('\n\n');
        const turn = new TurnItem(
          `turn:${e.seq || e.ts}`,
          e.durationMs,
          e.numTurns,
          e.costUsd,
          e.usage,
          e.contextTokens,
          answer,
          e.origin,
        );
        turn.turn = this.#turns;
        turn.owner = this;
        this.#append(null, turn);
        const u = this.usage;
        this.usage = {
          input: u.input + e.usage.input,
          output: u.output + e.usage.output,
          cacheRead: u.cacheRead + e.usage.cacheRead,
          cacheWrite: u.cacheWrite + e.usage.cacheWrite,
          // The CLI's running total when it reports one; else the sum of the turns.
          costUsd: e.totalCostUsd ?? (e.costUsd === null ? u.costUsd : (u.costUsd ?? 0) + e.costUsd),
          turns: u.turns + 1,
          durationMs: u.durationMs + (e.durationMs ?? 0),
          contextTokens: e.contextTokens ?? u.contextTokens,
          contextWindow: e.contextWindow ?? u.contextWindow,
          contextAt: e.contextTokens === null ? u.contextAt : e.ts,
        };
        this.#totals(e.modelUsage, false);
        this.#turnText = [];
        this.#lastStep = e.ts;
        this.#endTurn(true);
        // A queued message runs next: the chat keeps working (BT-09).
        if (e.queuedTurns > 0) this.#beginTurn(e.ts);
        break;
      }
      case 'turnFailed': {
        this.flush();
        this.#finishStreaming();
        this.#settleRunning('failed', true);
        const interrupted = e.interrupted || /interrupt/iu.test(e.subtype);
        this.#append(
          null,
          interrupted
            ? new NoticeItem(`notice:${e.seq || e.ts}`, 'interrupted')
            : new FailedItem(
                `fail:${e.seq || e.ts}`,
                e.subtype,
                e.message,
                e.startFailed ? { reason: e.startReason } : null,
              ),
        );
        this.#totals(e.modelUsage, true);
        this.#turnText = [];
        this.#lastStep = e.ts;
        this.#endTurn(true);
        if (e.queuedTurns > 0) this.#beginTurn(e.ts);
        break;
      }
      case 'compaction':
        this.#append(
          null,
          new NoticeItem(`notice:${e.seq || e.ts}`, e.phase === 'started' ? 'compacting' : 'compacted'),
        );
        break;
      case 'usage':
        // Each API response of the main conversation: the context ring's figure.
        if (e.contextTokens !== null)
          this.usage = { ...this.usage, contextTokens: e.contextTokens, contextAt: e.ts };
        if (e.messageId && e.usage) this.tokens.main(e.messageId, e.model, e.usage);
        break;
      case 'agentUsage':
        this.tokens.agent(e.toolUseId, e.messageId, e.model, e.usage, e.agentId);
        break;
      case 'init':
        if (e.reset) this.tokens.reset();
        break;
      case 'contextReport':
        this.contextReport = { report: e.report, at: e.ts };
        break;
      case 'warning': {
        if (e.code === 'inputNotSent') {
          // The message itself says it (its bubble reads "Not sent").
          const item = e.itemId ? this.#byItemId.get(e.itemId) : undefined;
          if (item) item.notSent = true;
          break;
        }
        // One note per code and process; a repeat counts on it (BT-05).
        const known = this.#warned.get(e.code);
        if (known) {
          known.count += 1;
          break;
        }
        const note = new NoticeItem(
          `warning:${e.seq || e.ts}:${e.code}`,
          'warning',
          e.message ?? '',
          e.code === 'unknownMessage' ? 'info' : 'warning',
          e.code,
        );
        this.#warned.set(e.code, note);
        this.#append(null, note);
        break;
      }
      case 'processStarted':
        // A new process may warn again, lists its own tasks and counts its tokens anew.
        this.#warned.clear();
        this.tokens.processStarted({ agent: (call, agent) => this.#stand(call, agent) });
        this.#live = [];
        break;
      case 'processExited':
        this.flush();
        this.#finishStreaming();
        this.#settleRunning('failed');
        this.#endTurn();
        break;
      case 'replayDone':
        // The replay ended without a process: nothing it showed runs on (CU-04).
        if (!e.running) {
          this.flush();
          this.#finishStreaming();
          this.#settleRunning('failed');
          this.#endTurn();
        }
        break;
      default:
        break;
    }
  }

  /**
   * The text or thinking item of a content block, created on its first delta, its start or
   * its final. Thinking without a start of its own is timed from the main conversation's
   * last visible step (a tool result, an answer, the prompt), not from the event just before
   * it, which often shares its time (CU-09).
   */
  #streamed(
    kind: 'text' | 'thinking',
    e: { messageId: string; blockIndex: number; parent: string | null; ts: number },
    prevTs: number,
    exactStart = false,
  ): StreamedItem {
    const key = `${kind === 'text' ? 't' : 'th'}:${e.messageId}:${e.blockIndex}`;
    const known = this.#byKey.get(key);
    if (known instanceof StreamedItem) return known;
    const thinkingStart = exactStart
      ? e.ts
      : e.parent === null && this.#lastStep > 0
        ? Math.min(this.#lastStep, e.ts)
        : prevTs;
    const item =
      kind === 'text' ? new TextItem(key, e.parent, e.ts) : new ThinkingItem(key, e.parent, thinkingStart);
    this.#append(e.parent, item);
    if (item instanceof TextItem && e.parent === null) this.#turnText.push(item);
    return item;
  }

  /**
   * The final text of a block an interrupt cut (`aborted`). It belongs above the turn's
   * "Interrupted" mark: a block first seen after that mark (its deltas never reached this
   * view) goes in before it, so the mark always follows the text it ended.
   */
  #interruptedText(
    e: { messageId: string; blockIndex: number; parent: string | null; ts: number },
    prevTs: number,
  ): TextItem {
    const key = `t:${e.messageId}:${e.blockIndex}`;
    const known = this.#byKey.get(key);
    if (known instanceof TextItem) return known;
    const last = this.#root.at(-1);
    const item = this.#streamed('text', e, prevTs) as TextItem;
    if (e.parent === null && last instanceof NoticeItem && last.notice === 'interrupted') {
      const at = this.#root.indexOf(item);
      this.#root.splice(at, 1);
      this.#root.splice(this.#root.indexOf(last), 0, item);
      this.#dirty.add(null);
    }
    return item;
  }

  /** A card was answered or closed: its call no longer waits. */
  #cardDone(requestId: string): void {
    const asked = this.#cardTool.get(requestId);
    if (asked === undefined) return;
    this.#cardTool.delete(requestId);
    this.#waitingFor.delete(asked);
    const tool = this.#byKey.get(asked);
    if (tool instanceof ToolItem && ![...this.#cardTool.values()].includes(asked)) tool.waiting = false;
  }

  #subagent(key: string, parent: string | null, ts: number): SubagentItem {
    const known = this.#byKey.get(key);
    if (known instanceof SubagentItem) return known;
    const sub = new SubagentItem(key, parent, ts);
    this.#append(parent, sub);
    return sub;
  }

  #container(parent: string | null): { list: ChatItem[]; owner: SubagentItem | ToolItem | null } {
    if (parent === null) return { list: this.#root, owner: null };
    const known = this.#byKey.get(parent);
    // Children of a call that is not a subagent (a forked Skill) attach to its row (G19).
    if (known instanceof ToolItem) return { list: known.list, owner: known };
    // A child seen before its Task call: the subagent block starts with it.
    const sub = known instanceof SubagentItem ? known : this.#subagent(parent, null, this.#lastTs);
    return { list: sub.list, owner: sub };
  }

  #append(parent: string | null, item: ChatItem): void {
    const { list, owner } = this.#container(parent);
    list.push(item);
    this.#byKey.set(item.key, item);
    this.#dirty.add(owner);
  }

  #countTool(parent: string | null): void {
    let key = parent;
    let guard = 0;
    while (key !== null && guard++ < 32) {
      const owner = this.#byKey.get(key);
      if (!(owner instanceof SubagentItem) && !(owner instanceof ToolItem)) break;
      owner.toolCount += 1;
      key = owner.parent;
    }
  }

  /** A new block began: earlier blocks of that level stopped streaming. */
  #finishStreaming(parent: string | null | undefined = undefined): void {
    for (const item of this.#pending.keys())
      if (parent === undefined || item.parent === parent) {
        item.text += this.#pending.get(item) ?? '';
        this.#pending.delete(item);
      }
    const visit = (list: readonly ChatItem[]) => {
      for (let i = list.length - 1, n = 0; i >= 0 && n < 8; i--, n++) {
        const item = list[i];
        if (
          item instanceof StreamedItem &&
          item.streaming &&
          (parent === undefined || item.parent === parent)
        ) {
          item.streaming = false;
          if (item instanceof ThinkingItem && item.endedAt === null) item.endedAt = this.#lastTs;
        }
        if ((item instanceof SubagentItem || item instanceof ToolItem) && parent === undefined)
          visit(item.list);
      }
    };
    visit(this.#root);
  }

  /**
   * Nothing runs on: at a turn's end (`turnEnd`), everything the turn started except the
   * subagents it launched in the background and their work (CU-05); at a process exit or
   * at the end of a replay without a process, everything.
   */
  #settleRunning(phase: 'done' | 'failed', turnEnd = false): void {
    for (const item of this.#byKey.values()) {
      if ((item instanceof ToolItem || item instanceof SubagentItem) && item.phase === 'running') {
        if (turnEnd && this.#inBackground(item)) continue;
        this.#settle(item, phase, this.#lastTs);
      }
    }
  }

  /** A background subagent ended: its own work still shown as running ends with it. */
  #settleWithin(sub: SubagentItem, phase: 'done' | 'failed', ts: number): void {
    const visit = (list: readonly ChatItem[], depth: number) => {
      if (depth > 32) return;
      for (const item of list) {
        if ((item instanceof ToolItem || item instanceof SubagentItem) && item.phase === 'running')
          this.#settle(item, phase, ts);
        if (item instanceof SubagentItem) visit(item.list, depth + 1);
      }
    };
    visit(sub.list, 0);
  }

  #settle(item: ToolItem | SubagentItem, phase: 'done' | 'failed', ts: number): void {
    // A call whose input never completed did not run.
    item.phase = item instanceof ToolItem && item.provisional ? 'failed' : phase;
    if (item instanceof ToolItem) item.waiting = false;
    if (item instanceof ToolItem && item.durationMs === null)
      item.durationMs = Math.max(0, ts - item.startedAt);
  }

  /** The CLI's totals at a turn's end (the turn's own calls have settled). */
  #totals(rows: readonly ModelUsage[] | null, cut: boolean): void {
    if (rows) this.tokens.turnCompleted(rows, { agent: (call, agent) => this.#stand(call, agent), cut });
  }

  /**
   * Where an agent stands when a turn ended, or its process. It may be at a response while the
   * CLI lists its task (for a workflow's agents the workflow's) or, within a background agent's
   * work, while its call runs. Else it answered, or it was cut.
   */
  #stand(call: string, agent: string): AgentStand {
    const task = this.#taskOf.get(call);
    if (this.#live.includes(agent) || (task !== undefined && this.#live.includes(task))) return 'works';
    const item = this.#byTask.get(agent) ?? this.#byKey.get(call);
    if (item instanceof SubagentItem && item.taskStatus !== null)
      return item.taskStatus === 'completed' ? 'done' : 'cut';
    // A task the CLI lists no more, without an end of it.
    if (task !== undefined || !(item instanceof SubagentItem || item instanceof ToolItem)) return 'cut';
    return item.phase === 'running' ? 'works' : item.phase === 'done' ? 'done' : 'cut';
  }

  /** The item is a running background subagent, or part of one's work. */
  #inBackground(item: ToolItem | SubagentItem): boolean {
    let current: ChatItem | undefined = item;
    for (let guard = 0; current && guard < 32; guard++) {
      if (current instanceof SubagentItem && current.backgrounded) return true;
      const parent: string | null = 'parent' in current ? current.parent : null;
      current = parent === null ? undefined : this.#byKey.get(parent);
    }
    return false;
  }

  #publish(): void {
    for (const owner of this.#dirty) {
      if (owner === null) this.items = this.#root.slice();
      else owner.children = owner.list.slice();
    }
    this.#dirty.clear();
    if (this.#queuedDirty) {
      this.queued = this.#queued.slice();
      this.#queuedDirty = false;
    }
  }
}

// ---------------------------------------------------------------------------------------
// Rows: what the list shows, with consecutive reads and searches, and consecutive edits,
// folded into groups

/** The space above a row: between turns, after a user message, between blocks or compact rows. */
export type RowSpace = 'none' | 'tight' | 'block' | 'lead' | 'turn';

/** What a group row folds: reads and searches ("Explored"), or edits and writes ("Edited"). */
export type GroupKind = 'explore' | 'edit';

export type ChatRow =
  | { kind: 'item'; key: string; item: ChatItem; space: RowSpace }
  | { kind: 'group'; key: string; tools: ToolItem[]; space: RowSpace; group: GroupKind };

/** Plan and question tools are shown by their cards, not as rows. */
function hidden(item: ChatItem): boolean {
  return item instanceof ToolItem && (item.toolKind === 'plan' || item.toolKind === 'question');
}

/** The group a row may join, or null: a call that waits, was denied or still streams its
 * input stands alone, so what it says is not folded away. */
function groupOf(item: ChatItem): GroupKind | null {
  if (!(item instanceof ToolItem) || item.provisional || item.waiting || item.denial) return null;
  return groupKind(item.toolKind);
}

const todoList = (item: ToolItem): string =>
  JSON.stringify(todosOf((item.input as Record<string, Value> | null)?.todos));

/**
 * Todo updates that are not rows: one that a later one of the same turn replaces (only the
 * turn's last update is a row), and one that leaves the list as the row before it showed
 * it (ux-audit P2-2: a row only when the list changes; the sticky card and the side panel
 * show the list as it changes).
 */
function hiddenTodos(items: readonly ChatItem[]): Set<ChatItem> {
  // A local set while the rows are built, not state.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const out = new Set<ChatItem>();
  let later = false;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i] as ChatItem;
    if (item.kind === 'user') later = false;
    else if (item instanceof ToolItem && item.toolKind === 'todo') {
      if (later) out.add(item);
      later = true;
    }
  }
  let shown: string | null = null;
  for (const item of items) {
    if (!(item instanceof ToolItem) || item.toolKind !== 'todo' || out.has(item)) continue;
    const list = todoList(item);
    if (list === shown) out.add(item);
    shown = list;
  }
  return out;
}

const compact = (row: { kind: string; item?: ChatItem }): boolean =>
  row.kind === 'group' ||
  (row.item !== undefined &&
    (row.item.kind === 'tool' ||
      row.item.kind === 'thinking' ||
      row.item.kind === 'subagent' ||
      row.item.kind === 'denial' ||
      (row.item.kind === 'notice' && row.item.notice === 'warning')));

/**
 * The rows of a list of items. `folded` leaves out more items: an answered card that its
 * tool row stands for (ux-audit P0-4).
 */
export function chatRows(items: readonly ChatItem[], folded?: (item: ChatItem) => boolean): ChatRow[] {
  const replaced = hiddenTodos(items);
  const visible = items.filter((item) => !hidden(item) && !replaced.has(item) && !folded?.(item));
  const rows: ChatRow[] = [];
  let prev: ChatRow | null = null;
  const space = (kind: 'item' | 'group', item?: ChatItem): RowSpace => {
    if (!prev) return 'none';
    if (item?.kind === 'user') return 'turn';
    if (prev.kind === 'item' && prev.item.kind === 'user') return 'lead';
    if (item?.kind === 'turn') return 'tight';
    if (compact({ kind, item }) && compact(prev)) return 'tight';
    return 'block';
  };
  for (let i = 0; i < visible.length; i++) {
    const item = visible[i] as ChatItem;
    const group = groupOf(item);
    if (item instanceof ToolItem && group) {
      const run: ToolItem[] = [item];
      while (i + 1 < visible.length) {
        const next = visible[i + 1] as ChatItem;
        if (!(next instanceof ToolItem) || groupOf(next) !== group) break;
        run.push(next);
        i++;
      }
      if (run.length > 1) {
        const row: ChatRow = { kind: 'group', key: item.key, tools: run, space: space('group'), group };
        rows.push(row);
        prev = row;
        continue;
      }
    }
    const row: ChatRow = { kind: 'item', key: item.key, item, space: space('item', item) };
    rows.push(row);
    prev = row;
  }
  return rows;
}

/** What an "Explored" group row says: how many reads and searches, and whether one still runs. */
export function groupSummary(tools: readonly ToolItem[]): {
  reads: number;
  searches: number;
  running: boolean;
  failed: number;
} {
  let reads = 0;
  let searches = 0;
  let failed = 0;
  let running = false;
  for (const tool of tools) {
    if (tool.toolKind === 'read') reads++;
    else searches++;
    if (tool.phase === 'running') running = true;
    if (tool.phase === 'failed') failed++;
  }
  return { reads, searches, running, failed };
}

/**
 * What an "Edited" group row says (ux-audit P1-7): the files edited or written (each once),
 * the lines added and removed in all, and whether one still runs.
 */
export function editSummary(tools: readonly ToolItem[]): {
  files: number;
  added: number;
  removed: number;
  running: boolean;
  failed: number;
} {
  // A local set while the summary is built, not state.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const files = new Set<string>();
  let added = 0;
  let removed = 0;
  let failed = 0;
  let running = false;
  for (const tool of tools) {
    const f = tool.input as Record<string, Value> | null;
    const path = f && typeof f === 'object' && !Array.isArray(f) ? (f.file_path ?? f.notebook_path) : null;
    files.add(typeof path === 'string' ? path.replace(/\\/gu, '/').toLowerCase() : tool.key);
    const counts = tool.diffs ? totalCounts(tool.diffs) : null;
    if (counts) {
      added += counts.added;
      removed += counts.removed;
    }
    if (tool.phase === 'running') running = true;
    if (tool.phase === 'failed') failed++;
  }
  return { files: files.size, added, removed, running, failed };
}
