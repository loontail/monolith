// The conversation itself: the user's prompts, the assistant's text
// and thinking (final blocks, live deltas and live counters), turn ends and compaction, and
// what the CLI tells the chat besides (notices, refusals, messages Stop cancelled).

import type { Value } from '$lib/ipc/client';
import type { ModelUsage, Usage } from '$lib/usage/tokens';
import { imageRef, type ImageRef } from './attachments';
import { list, num, obj, str, text } from './read';
import type { EventParser, EventParsers } from './registry';
import { answerReportOf, modelUsageOf, usageOf, type AnswerReport } from './usage';

export interface MessageAttachment {
  kind: 'image' | 'file';
  name: string;
  mediaType: string;
  /** The stored image: its thumbnail shows after a restart. */
  image?: ImageRef | null;
}

export interface TokenUsage extends Usage {
  /** Of the output, thinking (0 when the CLI gives no breakdown). */
  thinking: number;
}

/**
 * What started a turn (`result.origin`): `human`, `task-notification` (with the run of
 * the task that ended), `peer`, `channel`, `auto-continuation`, or a scheduled fire.
 */
export interface TurnOrigin {
  kind: string;
  runId: string | null;
}

/** Why a turn failed, in one word (`turnFailed.cause`); the conversation has a line for each. */
export const FAIL_CAUSES = [
  'limit',
  'auth',
  'overloaded',
  'contextFull',
  'modelNotFound',
  'network',
  'maxTurns',
  'budget',
  'start',
  'exit',
  'other',
] as const;
export type FailCause = (typeof FAIL_CAUSES)[number];

/** The window of the plan that refused a turn; null where the CLI did not say. */
export interface FailLimit {
  resetsAt: number | null;
  window: string | null;
}

export type ConversationEvent =
  | {
      type: 'userPrompt';
      text: string;
      attachments: MessageAttachment[];
      /** Sent while a turn ran or a card was open: the CLI takes it after its current step. */
      queued: boolean;
      /** Send now wrote it (`priority: "now"`): the CLI reads it in the running turn or stops that turn for it. */
      now: boolean;
    }
  /** A message another session or a channel put into the conversation (`origin`). */
  | { type: 'injected'; text: string; origin: string | null }
  | {
      type: 'textDelta' | 'thinkingDelta';
      messageId: string;
      blockIndex: number;
      delta: string;
      parent: string | null;
    }
  | {
      type: 'text';
      messageId: string;
      blockIndex: number;
      text: string;
      parent: string | null;
      /** An interrupt cut the block: this is the text so far (`aborted`). */
      interrupted: boolean;
      /** The structured copy of a typed `/context` or `/usage` answer (shown as a table). */
      report: AnswerReport | null;
      /** The code of an error this is the CLI's own sentence about: not an answer. */
      apiError: string | null;
      /** Its entry in the CLI's transcript, which a fork from it resumes at. */
      uuid: string | null;
    }
  | {
      type: 'thinking';
      messageId: string;
      blockIndex: number;
      text: string;
      redacted: boolean;
      parent: string | null;
      /** When the block began and how long it took (its `content_block_start`). */
      startedAt: number | null;
      durationMs: number | null;
      /** The CLI's last token estimate of the block while it streamed (`thinking_tokens`). */
      estimatedTokens: number | null;
    }
  | {
      type: 'turnCompleted';
      durationMs: number | null;
      numTurns: number | null;
      /** This turn's cost (an API-equivalent estimate); null when it is not known. */
      costUsd: number | null;
      /** The CLI's running total for the conversation. */
      totalCostUsd: number | null;
      usage: TokenUsage;
      /** The CLI's running totals per model (all calls, subagents included), when it has some. */
      modelUsage: ModelUsage[] | null;
      contextTokens: number | null;
      /** The context window of the main model (its `modelUsage` row), when known. */
      contextWindow: number | null;
      /** Messages that wait for turns of their own: the chat goes on working. */
      queuedTurns: number;
      /** What started it; null when the CLI did not say. */
      origin: TurnOrigin | null;
    }
  | {
      type: 'turnFailed';
      subtype: string;
      cause: FailCause;
      limit: FailLimit | null;
      message: string;
      interrupted: boolean;
      /** Why the process refused to start, when the CLI said. */
      startReason: string | null;
      /** The account a moved chat's first launch was refused in (`continueFailed`). */
      account: { id: string; name: string } | null;
      /** As on `turnCompleted`: an interrupted turn's result has the totals too. */
      modelUsage: ModelUsage[] | null;
      queuedTurns: number;
      origin: TurnOrigin | null;
      /** The CLI stopped it to read a Send now message (`sendNow`). */
      sendNow: boolean;
    }
  | {
      /**
       * A notice: the CLI's notification or informational text, or Monolith's own
       * (`source: "monolith"`, e.g. the CLI-version notice, `code: "cliVersionChanged"`).
       */
      type: 'notice';
      message: string;
      level: 'info' | 'notice' | 'warning';
      source: string;
      key: string | null;
      code: string | null;
    }
  | {
      /** The model refused; with `fallback`, another model answered instead. */
      type: 'refusal';
      fallback: boolean;
      originalModel: string | null;
      fallbackModel: string | null;
      message: string;
    }
  /**
   * These queued messages were dropped (their `userPrompt` item ids): by Stop (no
   * `reason`), or withdrawn by the user's Take back or Send now (the bubble goes).
   */
  | { type: 'cancelled'; itemIds: string[]; reason: 'takenBack' | 'sendNow' | null }
  /** Claude reads these queued messages now (`command_lifecycle started`). */
  | { type: 'started'; itemIds: string[] }
  /** The CLI withdrew these assistant blocks (`messageId:blockIndex` item ids). */
  | { type: 'retracted'; itemIds: string[]; reason: 'refusalFallback' | 'superseded' }
  | {
      type: 'compaction';
      phase: 'started' | 'finished';
      trigger: string | null;
      /** What the context held before it, when the CLI said. */
      preTokens: number | null;
      /** The CLI could not compact, or the process ended meanwhile. */
      failed: boolean;
      error: string | null;
    }
  | {
      /** A thinking block began (`started`), or the CLI's running token estimate for it (live only). */
      type: 'thinkingProgress';
      messageId: string | null;
      blockIndex: number | null;
      estimatedTokens: number;
      started: boolean;
    }
  | { type: 'outputProgress'; messageId: string; outputTokens: number };

function originOf(v: Value | undefined): TurnOrigin | null {
  const o = obj(v);
  const kind = str(o?.kind);
  return o && kind ? { kind, runId: str(o.runId) } : null;
}

const isCause = (v: string | null): v is FailCause => (FAIL_CAUSES as readonly (string | null)[]).includes(v);

/** An account as an event names it: its id and its name then. */
function accountOf(v: Value | undefined): { id: string; name: string } | null {
  const a = obj(v);
  const id = str(a?.id);
  const name = str(a?.name);
  return id && name ? { id, name } : null;
}

function limitOf(v: Value | undefined): FailLimit | null {
  const l = obj(v);
  return l ? { resetsAt: num(l.resetsAt), window: str(l.window) } : null;
}

function attachments(v: Value | undefined, sessionId: string): MessageAttachment[] {
  return list(v).flatMap((raw) => {
    const a = obj(raw);
    if (!a) return [];
    const kind = a.kind === 'image' ? 'image' : 'file';
    return [
      {
        kind,
        name: text(a.name),
        mediaType: text(a.mediaType),
        image: kind === 'image' ? imageRef(raw, sessionId) : null,
      },
    ];
  });
}

const delta: EventParser<ConversationEvent> = ({ p, base, kind, parent }) => ({
  ...base,
  type: kind === 'agentTextDelta' ? 'textDelta' : 'thinkingDelta',
  messageId: text(p.messageId),
  blockIndex: num(p.blockIndex) ?? 0,
  delta: text(p.delta),
  parent,
});

const compaction: EventParser<ConversationEvent> = ({ p, base, kind }) => ({
  ...base,
  type: 'compaction',
  phase: kind === 'compactionStarted' ? 'started' : 'finished',
  trigger: str(p.trigger),
  preTokens: num(p.preTokens),
  // The CLI could not compact, or the process ended meanwhile.
  failed: p.failed === true || str(p.ended) !== null,
  error: str(p.error),
});

export const conversationParsers: EventParsers<ConversationEvent> = {
  userPrompt: ({ p, base, event }) => ({
    ...base,
    type: 'userPrompt',
    text: text(p.text),
    attachments: attachments(p.attachments, event.sessionId),
    queued: p.queued === true,
    now: p.priority === 'now',
  }),
  userMessage: ({ p, base, parent }) => {
    const message = text(p.text);
    if (p.injected !== true || parent !== null || message.trim() === '') return null;
    return { ...base, type: 'injected', text: message, origin: str(p.origin) };
  },
  agentTextDelta: delta,
  agentThinkingDelta: delta,
  agentText: ({ p, base, event, parent }) => ({
    ...base,
    type: 'text',
    messageId: text(p.messageId) || `seq-${event.seq}`,
    blockIndex: num(p.blockIndex) ?? 0,
    text: text(p.text),
    parent,
    interrupted: p.interrupted === true,
    report: parent === null ? answerReportOf(p) : null,
    apiError: str(p.apiError) || null,
    uuid: str(p.uuid),
  }),
  agentThinking: ({ p, base, event, parent }) => ({
    ...base,
    type: 'thinking',
    messageId: text(p.messageId) || `seq-${event.seq}`,
    blockIndex: num(p.blockIndex) ?? 0,
    text: text(p.text),
    redacted: p.redacted === true,
    parent,
    startedAt: num(p.startedAt),
    durationMs: num(p.durationMs),
    estimatedTokens: num(p.estimatedTokens),
  }),
  turnCompleted: ({ p, base }) => {
    const u = usageOf(p.usage) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    return {
      ...base,
      type: 'turnCompleted',
      durationMs: num(p.durationMs),
      numTurns: num(p.numTurns),
      costUsd: num(p.costUsd),
      totalCostUsd: num(p.totalCostUsd),
      usage: { ...u, thinking: num(obj(p.usage)?.thinking) ?? 0 },
      modelUsage: modelUsageOf(p.modelUsage),
      contextTokens: num(p.contextTokens),
      contextWindow: num(p.contextWindow),
      queuedTurns: num(p.queuedTurns) ?? 0,
      origin: originOf(p.origin),
    };
  },
  turnFailed: ({ p, base }) => ({
    ...base,
    type: 'turnFailed',
    subtype: text(p.subtype) || 'error',
    cause: isCause(str(p.cause)) ? (p.cause as FailCause) : 'other',
    limit: limitOf(p.limit),
    message: text(p.message) || text(p.error),
    interrupted: p.interrupted === true,
    startReason: str(p.startupFailureReason),
    account: accountOf(p.account),
    modelUsage: modelUsageOf(p.modelUsage),
    queuedTurns: num(p.queuedTurns) ?? 0,
    origin: originOf(p.origin),
    sendNow: p.sendNow === true,
  }),
  notification: ({ p, base }) => {
    const message = text(p.message).trim();
    if (!message) return null;
    const level =
      p.level === 'warning' || p.level === 'error' ? 'warning' : p.level === 'notice' ? 'notice' : 'info';
    return {
      ...base,
      type: 'notice',
      message,
      level,
      source: text(p.source),
      key: str(p.key),
      code: str(p.code),
    };
  },
  modelRefusal: ({ p, base }) => ({
    ...base,
    type: 'refusal',
    fallback: p.fallback === true,
    originalModel: str(p.originalModel),
    fallbackModel: str(p.fallbackModel),
    message: text(p.message),
  }),
  messagesCancelled: ({ p, base }) => ({
    ...base,
    type: 'cancelled',
    itemIds: list(p.itemIds).flatMap((v) => (typeof v === 'string' ? [v] : [])),
    reason: p.reason === 'takenBack' || p.reason === 'sendNow' ? p.reason : null,
  }),
  messagesStarted: ({ p, base }) => ({
    ...base,
    type: 'started',
    itemIds: list(p.itemIds).flatMap((v) => (typeof v === 'string' ? [v] : [])),
  }),
  messagesRetracted: ({ p, base }) => ({
    ...base,
    type: 'retracted',
    itemIds: list(p.itemIds).flatMap((v) => (typeof v === 'string' ? [v] : [])),
    reason: p.reason === 'superseded' ? 'superseded' : 'refusalFallback',
  }),
  compactionStarted: compaction,
  compactionFinished: compaction,
  agentThinkingProgress: ({ p, base }) => ({
    ...base,
    type: 'thinkingProgress',
    messageId: str(p.messageId),
    blockIndex: num(p.blockIndex),
    estimatedTokens: num(p.estimatedTokens) ?? 0,
    started: p.started === true,
  }),
  outputProgress: ({ p, base }) => {
    const tokens = num(p.outputTokens);
    return tokens === null
      ? null
      : {
          ...base,
          type: 'outputProgress',
          messageId: text(p.messageId) || 'message',
          outputTokens: tokens,
        };
  },
};
