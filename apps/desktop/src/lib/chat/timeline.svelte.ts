// A chat's conversation built from its events: messages of
// the user and from outside, text and thinking blocks, tool calls, subagents with their own items,
// cards, the ends of turns, what changes the meaning of the conversation. What the transcript shows
// of it is turns.ts. Structure changes (a new item) publish a new list once per batch; streamed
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
  FailCause,
  FailLimit,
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
import { SvelteMap } from 'svelte/reactivity';
import { MarkdownStream } from './markdownStream';
import { TurnOutput } from './output.svelte';
import { toolDiffs, type ToolPhase } from './tools';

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
  /** Stop dropped it before its turn (`messagesCancelled`). */
  cancelled = $state(false);
  /** Take back or Send now is on its way for it: its buttons wait. */
  withdrawing = $state<'takeBack' | 'sendNow' | null>(null);
  /**
   * The runtime's id of its `userPrompt`, once known. State: a queued message's buttons wait for
   * it, and a view that read it while it was null must see it come.
   */
  itemId = $state<string | null>(null);

  constructor(key: string, ts: number, text: string, attachments: AttachmentView[], pending: boolean) {
    this.key = key;
    this.ts = ts;
    this.text = text;
    this.attachments = attachments;
    this.pending = pending;
  }
}

/** A message another session or a channel put into the conversation. */
export class InjectedItem {
  readonly kind = 'injected';
  constructor(
    readonly key: string,
    readonly ts: number,
    readonly text: string,
    /** `peer`, `channel`, or another word of the CLI. */
    readonly origin: string | null,
  ) {}
}

/** Shared by text and thinking: text that streams, then completes. */
abstract class StreamedItem {
  readonly key: string;
  readonly parent: string | null;
  /** When it began (a thinking block's exact start replaces the guess). */
  startedAt = $state(0);
  text = $state('');
  streaming = $state(true);
  /**
   * The CLI withdrew it: the refused answer a fallback model replaced
   * (`refusalFallback`), or a block a later one superseded.
   */
  retracted = $state<'refusalFallback' | 'superseded' | null>(null);

  constructor(key: string, parent: string | null, startedAt: number) {
    this.key = key;
    this.parent = parent;
    this.startedAt = startedAt;
  }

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

  /** The model reply it is a block of (its key is `t:<message>:<block>` or `th:<message>:<block>`). */
  get messageId(): string {
    return this.key.slice(this.key.indexOf(':') + 1, this.key.lastIndexOf(':'));
  }
}

export class TextItem extends StreamedItem {
  readonly kind = 'text';
  /** An interrupt cut the block: its text is what streamed until then. */
  interrupted = $state(false);
  /** The structured copy of a typed `/context` or `/usage` answer: shown as a table. */
  report = $state.raw<AnswerReport | null>(null);
  /** The code of the error it is the CLI's own sentence about; null for an answer. */
  apiError = $state<string | null>(null);
  /** Its entry in the CLI's transcript (a truncating fork starts there); null where not known. */
  uuid = $state<string | null>(null);
}

export class ThinkingItem extends StreamedItem {
  readonly kind = 'thinking';
  redacted = $state(false);
  endedAt = $state<number | null>(null);
  /** The CLI's estimate of its tokens (`thinking_tokens`): it grows while the block streams. */
  estimate = $state<number | null>(null);
  /** There is something to read in it. */
  readonly readable: boolean = $derived(!this.redacted && this.text.trim() !== '');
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
   * Its input still streams: the row reads "Writing <name>… 12 KB" until
   * `toolCallStarted` brings the input.
   */
  provisional = $state(false);
  /** Bytes of the streaming input so far. */
  inputBytes = $state(0);
  /** A card asks about it: "Waiting for approval" instead of "Running". */
  waiting = $state(false);
  /**
   * When its card was answered and it began to run; null when it never waited. Its own time counts
   * from here: `durationMs` runs from the call, the wait for the answer included.
   */
  ranFrom = $state<number | null>(null);
  /** The CLI denied it without asking (`permission_denied`). */
  denial = $state.raw<Denial | null>(null);
  /**
   * Rows that ran inside it (a forked Skill's text and calls): they attach here and
   * never replace the row.
   */
  children = $state.raw<ChatItem[]>([]);
  readonly list: ChatItem[] = [];
  /** Tool calls inside it, nested ones included. */
  toolCount = $state(0);
  /** The chat's turn it was called in, 0 for the first. */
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
   * call returned and the turn ended, until its task ends.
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

/** The end of a turn of the CLI. */
abstract class TurnEnd {
  /** Which turn of its timeline it ends, 0 for the first. */
  turn = 0;
  constructor(
    readonly key: string,
    readonly ts: number,
    /** What started the turn, when the CLI said. */
    readonly origin: TurnOrigin | null,
  ) {}
}

/** A turn that ended with its answer. */
export class TurnItem extends TurnEnd {
  readonly kind = 'turn';
  constructor(
    key: string,
    ts: number,
    origin: TurnOrigin | null,
    readonly durationMs: number | null,
    readonly usage: TokenUsage,
  ) {
    super(key, ts, origin);
  }
}

/** Why a turn failed (chat/failure.ts has the line for it). */
export interface Failure {
  cause: FailCause;
  /** The provider's own word, for the log. */
  subtype: string;
  /** The CLI's sentence, or ''. */
  message: string;
  limit: FailLimit | null;
  /** Why the start was refused, when the CLI said. */
  reason: string | null;
  /** What a process that ended printed last, with its exit code, or ''. */
  details: string;
  /** The account a moved chat's first launch was refused in: the line names it and offers it the summary. */
  account?: { id: string; name: string } | null;
}

export class FailedItem extends TurnEnd {
  readonly kind = 'failed';
  constructor(
    key: string,
    ts: number,
    origin: TurnOrigin | null,
    readonly failure: Failure,
  ) {
    super(key, ts, origin);
  }
}

/** A turn the user stopped, or that ended with its process. */
export class StoppedItem extends TurnEnd {
  readonly kind = 'stopped';
}

export type TurnEndItem = TurnItem | FailedItem | StoppedItem;

export type NoticeKind =
  | 'compacted'
  /** The model refused; with `model`, that one answered instead. */
  | 'refusal'
  /** The runtime closed the chat's process (a restart, room for another chat): approvals are asked again. */
  | 'restart';

/**
 * The notices of the runtime that are lines of the conversation, for what they mean to the user alone
 * (approvals are asked again); what the runtime did and why is the Context Log's. All other notices
 * are rows of the log only.
 */
const RESTARTS: ReadonlySet<string> = new Set(['toolsRestart', 'bypassRestart', 'chatEvicted']);

/** A notice of the runtime the conversation shows as a line of its own. */
export const inConversation = (code: string | null): boolean => code !== null && RESTARTS.has(code);

export class NoticeItem {
  readonly kind = 'notice';
  constructor(
    readonly key: string,
    readonly notice: NoticeKind,
    /** The sentence of a refusal or of the runtime. */
    readonly text: string = '',
    /** The model that answered instead. */
    readonly model: string | null = null,
  ) {}
}

/** The chat goes on in another account from here. */
export class AccountMoveItem {
  readonly kind = 'accountMove';
  /** It is the last one, and no message followed: it can be undone. */
  undoable = $state(true);
  constructor(
    readonly key: string,
    readonly seq: number,
    readonly from: string,
    readonly to: string,
    readonly at: number,
  ) {}
}

/** A summary of this chat started another one. */
export class HandOffItem {
  readonly kind = 'handOff';
  constructor(
    readonly key: string,
    readonly sessionId: string,
    readonly title: string,
    readonly at: number,
  ) {}
}

/** A call the CLI denied without asking, when no row of the call is shown. */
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
  | InjectedItem
  | TextItem
  | ThinkingItem
  | ToolItem
  | SubagentItem
  | CardItem
  | TurnEndItem
  | NoticeItem
  | DenialItem
  | AccountMoveItem
  | HandOffItem;

/** A plan the agent asked to approve (ExitPlanMode), one version of the chat's plan document. */
export interface PlanDoc {
  text: string;
  ts: number;
  /** The ExitPlanMode call, when the plan came with one. */
  toolUseId: string | null;
  /** The plan card, when the plan came with one. */
  requestId: string | null;
}

/** About how many characters a call's input is as the model wrote it (its JSON). */
function inputSize(input: Value): number {
  try {
    return JSON.stringify(input)?.length ?? 0;
  } catch {
    return 0;
  }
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
  /** API-equivalent estimate, not what a subscription bills. */
  costUsd: number | null;
  turns: number;
  durationMs: number;
  /** What the context held after the last API response (its input, cache and output). */
  contextTokens: number | null;
  /** The main model's context window, from the last turn that named it. */
  contextWindow: number | null;
  /**
   * When `contextTokens` was reported, or when the context started over (`/clear`, a compaction)
   * and left it unknown: a context report from before no longer counts.
   */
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
  /** What the model wrote in the turn that runs (the tokens its line of work says). */
  readonly output = new TurnOutput();
  /**
   * The exact output of each model reply of the main conversation, by its message id (its
   * `message_delta`: `outputProgress` live, `usageUpdated` stored): its last text says it.
   */
  readonly replies = new SvelteMap<string, number>();
  /** The latest context breakdown an open Usage view asked for, with its time. */
  contextReport = $state.raw<{ report: ContextReport; at: number } | null>(null);
  /** Finished edits and writes, oldest first (the Changes panel). */
  edits = $state.raw<ToolItem[]>([]);
  /** Every subagent of the chat at any depth, in the order they came (the Agents panel). */
  agents = $state.raw<SubagentItem[]>([]);
  /** Every plan the agent asked to approve, oldest first; they stay after the answer. */
  plans = $state.raw<readonly PlanDoc[]>([]);

  /** The latest plan (the plan document shows it unless a record asked for its own). */
  get plan(): PlanDoc | null {
    return this.plans.at(-1) ?? null;
  }

  /** A plan by its card or its call; null for one this chat never had. */
  planOf(key: string): PlanDoc | null {
    return this.plans.find((p) => p.requestId === key || p.toolUseId === key) ?? null;
  }

  /** A plan came: a new version, or the call's own when its card names it. */
  #plan(next: PlanDoc): void {
    const at = this.plans.findIndex(
      (p) =>
        (next.toolUseId !== null && p.toolUseId === next.toolUseId) ||
        (next.requestId !== null && p.requestId === next.requestId),
    );
    if (at < 0) {
      this.plans = [...this.plans, next];
      return;
    }
    const known = this.plans[at];
    const merged = { ...known, ...next, requestId: next.requestId ?? known?.requestId ?? null };
    this.plans = this.plans.map((p, i) => (i === at ? merged : p));
  }
  /** A turn is in progress since the last user message. */
  turnOpen = $state(false);
  /** The CLI compacts the context now. */
  compacting = $state(false);
  /** The turn the checklist last changed in, and how many turns ended. */
  #todosTurn = $state(-2);
  #ended = $state(0);
  /**
   * Messages sent while a turn ran: shown after the conversation until that turn ends, so
   * the turn's own text keeps streaming above them.
   */
  queued = $state.raw<UserItem[]>([]);
  /**
   * The session goal the user set with a typed `/goal <condition>` (the goal chip),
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
  /** The call each open card asks about (`payload.toolUseId`), by request id. */
  readonly #cardTool = new Map<string, string>();
  /** Calls a card asks about before their row came. */
  readonly #waitingFor = new Set<string>();
  /** What this process warned of, by code: the sentence of a refusal that ended it. */
  readonly #warned = new Map<string, string>();
  readonly #pending = new Map<StreamedItem, string>();
  /* eslint-enable svelte/prefer-svelte-reactivity */
  readonly #queued: UserItem[] = [];
  #queuedDirty = false;
  readonly #agents: SubagentItem[] = [];
  #agentsDirty = false;
  #flushQueued = false;
  #lastTs = 0;
  /** The time of the main conversation's last visible step (thinking is timed from it). */
  #lastStep = 0;
  #local = 0;
  /** Turns that ended so far. */
  #turns = 0;
  /** The CLI works, whoever started it (its last status). */
  #working = false;
  /**
   * The open turn is the CLI's: its message was confirmed (`userPrompt`), or the CLI began it. A
   * message the runtime has not taken yet opens a turn of the view only.
   */
  #cliTurn = false;
  /** The running process came as far as its first init. */
  #initialized = false;
  #lastMove: AccountMoveItem | null = null;
  /** A Send now message that came while a turn ran: that turn may stop for it. */
  #sentNow: UserItem | null = null;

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
      // Not the CLI's turn yet: only its `userPrompt` makes it one.
      const cli = this.turnOpen && this.#cliTurn;
      this.#beginTurn(ts);
      this.#cliTurn = cli;
    }
    this.#publish();
    return item;
  }

  /**
   * The runtime took the message and named its `userPrompt` (`session_send`'s item id): the
   * bubble is confirmed by that id from now on, never by its text. When the event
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
    this.#cliTurn = false;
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
   * The subagent a card's call runs in: the call's own row, else the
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

  /** A turn begins with its user message. */
  #beginTurn(ts: number): void {
    this.output.reset();
    this.turnOpen = true;
    this.#cliTurn = true;
    this.#lastStep = ts;
    // A message answers for the move before it.
    if (this.#lastMove) this.#lastMove.undoable = false;
  }

  #setTodos(todos: Todo[]): void {
    this.todos = todos;
    this.#todosTurn = this.#turns;
  }

  /** The checklist moved in the turn that runs or the one before it. */
  get todosMoved(): boolean {
    return this.#todosTurn >= this.#ended - 1;
  }

  /** What ends the turn that runs, at its place in the conversation (or before `before`). */
  #end(item: TurnEndItem, before?: ChatItem): void {
    item.turn = this.#turns;
    if (!before) {
      this.#append(null, item);
      return;
    }
    this.#root.splice(this.#root.indexOf(before), 0, item);
    this.#byKey.set(item.key, item);
    this.#dirty.add(null);
  }

  /** The turn ended: messages that waited for it join the transcript (they come next). */
  #endTurn(reported = false): void {
    // A turn the CLI started itself opens without a user message: its report counts it.
    if (reported || this.turnOpen) this.#turns += 1;
    this.#ended = this.#turns;
    this.output.reset();
    this.turnOpen = false;
    this.#cliTurn = false;
    this.compacting = false;
    if (this.#queued.length === 0) return;
    for (const item of this.#queued.splice(0)) this.#append(null, item);
    this.#queuedDirty = true;
  }

  #userPrompt(e: Extract<ChatEvent, { type: 'userPrompt' }>): void {
    const goal = goalAfter(e.text);
    if (goal !== undefined) this.goal = goal;
    // By its id first; a bubble whose send has not returned yet (no id) by its text. A bubble
    // bound to another id is never taken by text (two sends of the same words).
    const pendingText = (x: ChatItem) =>
      x instanceof UserItem && x.pending && x.itemId === null && x.text === e.text;
    const known = e.itemId ? this.#byItemId.get(e.itemId) : undefined;
    const local =
      known ??
      (this.#queued.find(pendingText) as UserItem | undefined) ??
      (this.#root.find(pendingText) as UserItem | undefined);
    const waiting = local !== undefined && this.#queued.includes(local);
    // Queued behind a running turn: that turn's text keeps streaming above it.
    const queued = e.queued && this.turnOpen && (local === undefined || waiting);
    const running = this.turnOpen;
    if (!queued) this.#finishStreaming();
    if (local) {
      local.pending = false;
      if (e.itemId) {
        local.itemId = e.itemId;
        this.#byItemId.set(e.itemId, local);
      }
      // Its images as the runtime stored them, in order: the preview shows on, the original is kept.
      const stored = e.attachments.filter((a) => a.kind === 'image');
      const own = local.attachments.filter((a) => a.kind === 'image');
      own.forEach((a, i) => (a.image ??= stored[i]?.image ?? null));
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
    this.#sentNow = e.now && running ? (local ?? this.#byItemId.get(e.itemId ?? '') ?? null) : null;
    this.#beginTurn(e.ts);
  }

  #apply(e: ChatEvent): void {
    const prevTs = this.#lastTs || e.ts;
    this.#lastTs = e.ts;
    switch (e.type) {
      case 'userPrompt':
        this.#userPrompt(e);
        break;
      case 'injected':
        this.#finishStreaming();
        this.#append(null, new InjectedItem(`user:${e.itemId ?? e.seq}`, e.ts, e.text, e.origin));
        this.#lastStep = e.ts;
        break;
      case 'status':
        this.#working = e.state === 'working' || e.state === 'needsYou';
        break;
      case 'thinkingProgress': {
        if (e.messageId !== null) this.output.thinking(e.messageId, e.blockIndex, e.estimatedTokens);
        if (e.messageId !== null && e.blockIndex !== null) {
          const known = this.#byKey.get(`th:${e.messageId}:${e.blockIndex}`);
          if (known instanceof ThinkingItem) {
            if (e.estimatedTokens > 0) known.estimate = Math.max(known.estimate ?? 0, e.estimatedTokens);
            break;
          }
          // The block began now: it shows at once, timed from here.
          this.#streamed(
            'thinking',
            { messageId: e.messageId, blockIndex: e.blockIndex, parent: null, ts: e.ts },
            e.ts,
            true,
          );
        }
        break;
      }
      case 'textDelta':
      case 'thinkingDelta': {
        if (e.delta === '') break;
        if (e.parent === null)
          this.output.delta(
            e.type === 'textDelta' ? 'text' : 'thinking',
            e.messageId,
            e.blockIndex,
            e.delta.length,
          );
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
        if (item instanceof TextItem && e.type === 'text') {
          if (e.report) item.report = e.report;
          item.apiError = e.apiError;
          item.uuid = e.uuid;
        }
        if (item instanceof ThinkingItem) {
          item.redacted = e.type === 'thinking' && e.redacted;
          // The CLI's last estimate, kept with the block (a replay has no live estimate).
          if (e.type === 'thinking' && e.estimatedTokens !== null && e.estimatedTokens > 0)
            item.estimate = e.estimatedTokens;
          item.endedAt = e.ts;
          // Its own start and length (partial messages on): exact, also in a replay.
          if (e.type === 'thinking' && e.startedAt !== null && e.startedAt > 0) {
            item.startedAt = e.startedAt;
            item.endedAt = e.durationMs !== null ? e.startedAt + Math.max(0, e.durationMs) : e.ts;
          }
        }
        if (e.parent === null) this.#lastStep = e.ts;
        break;
      }
      case 'notice':
        if (inConversation(e.code)) this.#append(null, new NoticeItem(`notice:${e.seq || e.ts}`, 'restart'));
        break;
      case 'refusal':
        this.#append(
          null,
          new NoticeItem(
            `refusal:${e.seq || e.ts}`,
            'refusal',
            e.message,
            e.fallback ? (e.fallbackModel ?? null) : null,
          ),
        );
        break;
      case 'cancelled':
        for (const id of e.itemIds) {
          const item = this.#byItemId.get(id);
          if (!item) continue;
          // Taken back after the CLI's receipt: the bubble goes, also in a replay.
          if (e.reason !== null) this.#withdraw(item);
          else item.cancelled = true;
        }
        break;
      case 'started':
        // A message sent mid-turn that Claude reads now: it joins the conversation here,
        // between what came before it and what answers it.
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
        this.#cardDone(e.requestId, e.ts);
        break;
      case 'cardClosed':
        this.#cardDone(e.requestId, e.ts);
        break;
      case 'toolInput': {
        // The call's input streams (main conversation, live only): a provisional row with
        // the bytes so far. Agents, plans and questions wait for their call.
        this.output.toolInput(e.toolUseId, e.messageId, e.bytes);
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
        // Its whole input, for a call whose input streamed in a response of the main conversation.
        if (e.parent === null) this.output.toolInput(e.toolUseId, null, inputSize(e.input));
        const known = this.#byKey.get(e.toolUseId);
        if (known instanceof ToolItem && known.provisional && e.kind !== 'task') {
          // The streamed input is complete: the provisional row becomes the call.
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
          if (text) this.#plan({ text, ts: e.ts, toolUseId: e.toolUseId, requestId: null });
        }
        if (e.kind === 'todo') {
          const todos = todosOf((e.input as Record<string, Value> | null)?.todos);
          if (todos.length > 0) this.#setTodos(todos);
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
          if (item.toolKind === 'edit' || item.toolKind === 'write') {
            this.edits = [...this.edits, item];
          }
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
        // The settle rule's input: a subagent moved to the background (Ctrl+B) runs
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
        this.#setTodos(e.todos);
        break;
      case 'cardOpened': {
        const key = `card:${e.request.id}`;
        if (!this.#byKey.has(key)) this.#append(null, new CardItem(e.request.id, e.ts));
        // The call it asks about waits for the answer.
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
          if (text) this.#plan({ text, ts: e.ts, toolUseId, requestId: e.request.id });
        }
        break;
      }
      case 'turnCompleted': {
        this.flush();
        this.#finishStreaming();
        this.#settleRunning('done', true);
        this.#end(new TurnItem(`turn:${e.seq || e.ts}`, e.ts, e.origin, e.durationMs, e.usage));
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
        this.#lastStep = e.ts;
        this.#endTurn(true);
        // A queued message runs next: the chat keeps working.
        if (e.queuedTurns > 0) this.#beginTurn(e.ts);
        break;
      }
      case 'turnFailed': {
        this.flush();
        this.#finishStreaming();
        this.#settleRunning('failed', true);
        const key = `turn:${e.seq || e.ts}`;
        const now = e.interrupted && e.sendNow ? this.#sentNow : null;
        this.#sentNow = null;
        if (now && this.#root.includes(now)) {
          // The CLI stopped this turn to read a Send now message it had not read in it (the
          // runtime's `sendNow`), which stands after it already: what the turn said after it (a cut
          // text the CLI stored on stopping) and the turn's line go before that message, and the
          // message's own turn runs on.
          const at = this.#root.indexOf(now);
          const late = this.#root.splice(at + 1);
          this.#root.splice(at, 0, ...late);
          this.#end(new StoppedItem(key, e.ts, e.origin), now);
          this.#totals(e.modelUsage, true);
          this.#lastStep = e.ts;
          this.#turns += 1;
          this.#ended = this.#turns;
          this.output.reset();
          break;
        }
        this.#end(
          e.interrupted
            ? new StoppedItem(key, e.ts, e.origin)
            : new FailedItem(key, e.ts, e.origin, {
                cause: e.cause,
                subtype: e.subtype,
                message: e.message,
                limit: e.limit,
                reason: e.startReason,
                details: '',
                account: e.account,
              }),
        );
        this.#totals(e.modelUsage, true);
        this.#lastStep = e.ts;
        this.#endTurn(true);
        if (e.queuedTurns > 0) this.#beginTurn(e.ts);
        break;
      }
      case 'compaction':
        this.compacting = e.phase === 'started';
        if (e.phase === 'finished' && !e.failed) {
          this.#append(null, new NoticeItem(`notice:${e.seq || e.ts}`, 'compacted'));
          this.#contextOver(e.ts);
        }
        break;
      case 'accountMoved': {
        if (this.#lastMove) this.#lastMove.undoable = false;
        this.#lastMove = new AccountMoveItem(`move:${e.seq}`, e.seq, e.from, e.to, e.ts);
        this.#append(null, this.#lastMove);
        break;
      }
      case 'accountMoveUndone': {
        const move = this.#byKey.get(`move:${e.of}`);
        const at = move ? this.#root.indexOf(move) : -1;
        if (!move || at < 0) break;
        this.#root.splice(at, 1);
        this.#byKey.delete(move.key);
        this.#dirty.add(null);
        if (this.#lastMove === move) this.#lastMove = null;
        break;
      }
      case 'handedOff':
        this.#append(null, new HandOffItem(`handoff:${e.seq || e.ts}`, e.sessionId, e.title, e.ts));
        break;
      case 'usage':
        // Each API response of the main conversation: the context ring's figure.
        if (e.contextTokens !== null)
          this.usage = { ...this.usage, contextTokens: e.contextTokens, contextAt: e.ts };
        if (e.messageId && e.usage) {
          this.tokens.main(e.messageId, e.model, e.usage);
          this.output.exact(e.messageId, e.usage.output);
          this.replies.set(e.messageId, e.usage.output);
        }
        break;
      case 'outputProgress':
        this.output.exact(e.messageId, e.outputTokens);
        this.replies.set(e.messageId, e.outputTokens);
        break;
      case 'agentUsage':
        this.tokens.agent(e.toolUseId, e.messageId, e.model, e.usage, e.agentId);
        break;
      case 'init':
        this.#initialized = true;
        if (e.reset) {
          this.tokens.reset();
          this.#contextOver(e.ts);
        }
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
        this.#warned.set(e.code, e.message ?? '');
        break;
      }
      case 'processStarted':
        // A new process may warn again, lists its own tasks and counts its tokens anew.
        this.#warned.clear();
        this.#initialized = false;
        this.tokens.processStarted({ agent: (call, agent) => this.#stand(call, agent) });
        this.#live = [];
        break;
      case 'processExited':
        this.flush();
        this.#finishStreaming();
        this.#settleRunning('failed');
        // Only a turn the CLI had ends here. A message it has not taken yet waits for the next
        // process: the runtime closes an idle one before a send that restarts it (bypass, tools).
        if ((this.turnOpen && this.#cliTurn) || this.#working) {
          this.#cut(e);
          this.#endTurn(true);
        }
        this.#working = false;
        this.compacting = false;
        break;
      case 'replayDone':
        // The replay ended without a process: nothing it showed runs on.
        if (!e.running) {
          this.flush();
          this.#finishStreaming();
          this.#settleRunning('failed');
          this.#endTurn();
          this.#working = false;
        }
        break;
      default:
        break;
    }
  }

  /**
   * The context started over: how full the old one was says nothing of the new one, until the next
   * response or context report tells it. The window stays the model's.
   */
  #contextOver(at: number): void {
    this.usage = { ...this.usage, contextTokens: null, contextAt: at };
  }

  /** The process ended in a turn, which has no end of its own. */
  #cut(e: Extract<ChatEvent, { type: 'processExited' }>): void {
    const key = `turn:${e.seq || e.ts}`;
    if (e.refused === null && (e.stopRequested || e.idleExit || e.appExit)) {
      this.#end(new StoppedItem(key, e.ts, null));
      return;
    }
    const printed = e.error?.trim() ?? '';
    const message = e.refused !== null ? (this.#warned.get(e.refused) ?? '') : (printed.split('\n')[0] ?? '');
    this.#end(
      new FailedItem(key, e.ts, null, {
        cause: this.#initialized && e.refused === null ? 'exit' : 'start',
        subtype: e.refused ?? 'processExited',
        message,
        limit: null,
        reason: null,
        details: [e.exitCode !== null ? `exit ${e.exitCode}` : '', printed].filter(Boolean).join('\n'),
      }),
    );
  }

  /**
   * The text or thinking item of a content block, created on its first delta, its start or
   * its final. Thinking without a start of its own is timed from the main conversation's
   * last visible step (a tool result, an answer, the prompt), not from the event just before
   * it, which often shares its time. A subagent's comes whole and untimed (its messages are not
   * streamed): it starts and ends where it came, and says no time.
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
    const thinkingStart =
      exactStart || e.parent !== null ? e.ts : this.#lastStep > 0 ? Math.min(this.#lastStep, e.ts) : prevTs;
    const item =
      kind === 'text' ? new TextItem(key, e.parent, e.ts) : new ThinkingItem(key, e.parent, thinkingStart);
    this.#append(e.parent, item);
    return item;
  }

  /**
   * The final text of a block an interrupt cut (`aborted`). It belongs above the turn's end: a
   * block first seen after it (its deltas never reached this view) goes in before it, so the end
   * always follows the text it ended.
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
    if (e.parent === null && last instanceof StoppedItem) {
      const at = this.#root.indexOf(item);
      this.#root.splice(at, 1);
      this.#root.splice(this.#root.indexOf(last), 0, item);
      this.#dirty.add(null);
    }
    return item;
  }

  /** A card was answered or closed at `ts`: its call no longer waits, and runs from then. */
  #cardDone(requestId: string, ts: number): void {
    const asked = this.#cardTool.get(requestId);
    if (asked === undefined) return;
    this.#cardTool.delete(requestId);
    this.#waitingFor.delete(asked);
    const tool = this.#byKey.get(asked);
    if (tool instanceof ToolItem && tool.waiting && ![...this.#cardTool.values()].includes(asked)) {
      tool.waiting = false;
      if (tool.phase === 'running') tool.ranFrom = Math.max(ts, tool.startedAt);
    }
  }

  #subagent(key: string, parent: string | null, ts: number): SubagentItem {
    const known = this.#byKey.get(key);
    if (known instanceof SubagentItem) return known;
    const sub = new SubagentItem(key, parent, ts);
    this.#append(parent, sub);
    this.#agents.push(sub);
    this.#agentsDirty = true;
    return sub;
  }

  #container(parent: string | null): { list: ChatItem[]; owner: SubagentItem | ToolItem | null } {
    if (parent === null) return { list: this.#root, owner: null };
    const known = this.#byKey.get(parent);
    // Children of a call that is not a subagent (a forked Skill) attach to its row.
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
   * subagents it launched in the background and their work; at a process exit or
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
    if (this.#agentsDirty) {
      this.agents = this.#agents.slice();
      this.#agentsDirty = false;
    }
  }
}
