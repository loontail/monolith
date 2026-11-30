// The event contract of the structured transport, read
// from core events. This folder is the one place that knows event kind names and payload
// field names: a rename in the transport is a change here only. Parsing is tolerant:
// a missing field gets a neutral value, an unknown kind is dropped, nothing throws.
// Everything here is data to show; nothing in an event ever authorizes an action
// (constraint 11).
//
// Each area file owns its kinds: its event variants and a parser map. A new area
// is one import and one line in AREAS below; ChatEvent follows from the parsers' types.

import type { SessionEvent } from '$lib/runtime/types';
import { attentionParsers } from './attention';
import { bypassParsers } from './bypass';
import { cardParsers } from './cards';
import { conversationParsers } from './conversation';
import { extensionParsers } from './extensions';
import { hookParsers } from './hooks';
import { lifecycleParsers } from './lifecycle';
import { moveParsers } from './moves';
import { optionParsers } from './options';
import { kindName, obj, str } from './read';
import { parserRegistry, type Base, type EventParsers } from './registry';
import { taskParsers } from './tasks';
import { toolParsers } from './tools';
import { usageParsers } from './usage';

export type { ImageRef, StructuredResult } from './attachments';
export type { AttentionEvent } from './attention';
export { imageRef, imageRefs, STRUCTURED_VERSION, structuredOf } from './attachments';
export type { BypassEvent } from './bypass';
export type { AnswerRecord, CardEvent } from './cards';
export type {
  ConversationEvent,
  FailCause,
  FailLimit,
  MessageAttachment,
  TokenUsage,
  TurnOrigin,
} from './conversation';
export { FAIL_CAUSES } from './conversation';
export { choicesOf, EMPTY_CHOICES } from './extensions';
export type {
  CatalogAgent,
  ExtensionChoices,
  ExtensionsEvent,
  LoadedInit,
  LoadedPlugin,
  McpServer,
  McpServerView,
  McpTool,
  PluginError,
  SessionCatalog,
  SlashCommand,
} from './extensions';
export type { HookEvent, HookOutcome } from './hooks';
export type { ChatState, LifecycleEvent } from './lifecycle';
export { chatStateOf, optionsOf, stateOf, storedStatus } from './lifecycle';
export type { MoveEvent } from './moves';
export type { OptionsEvent } from './options';
export { kindName } from './read';
export type {
  LiveTask,
  ScheduledJob,
  TaskEndStatus,
  TaskEvent,
  TaskKind,
  TaskState,
  TaskUsage,
  WorkflowAgentRow,
  WorkflowAgents,
  WorkflowAgentState,
  WorkflowPhaseProgress,
  WorkflowProgress,
} from './tasks';
export { isAgentWork, taskKindOf } from './tasks';
export type {
  BackgroundLaunch,
  Denial,
  DenialBy,
  Todo,
  TodoSource,
  TodoStatus,
  ToolEvent,
  ToolKind,
  ToolResult,
} from './tools';
export { denialBy, todosOf } from './tools';
export type {
  AnswerReport,
  ContextCategory,
  ContextReport,
  MessageBreakdown,
  UsageEvent,
  UsageLimitRow,
  UsageReport,
} from './usage';
export { contextReportOf, usageReportOf } from './usage';

/** Every area's parsers (a kind belongs to exactly one area). */
const AREAS = {
  lifecycle: lifecycleParsers,
  conversation: conversationParsers,
  tools: toolParsers,
  tasks: taskParsers,
  cards: cardParsers,
  usage: usageParsers,
  options: optionParsers,
  extensions: extensionParsers,
  hooks: hookParsers,
  bypass: bypassParsers,
  moves: moveParsers,
  attention: attentionParsers,
};

/** The event variants an area's parsers produce. */
type EventsOf<P> = P extends EventParsers<infer E> ? E : never;
type AreaEvent = EventsOf<(typeof AREAS)[keyof typeof AREAS]>;

export type ChatEvent = Base & AreaEvent;

export type ChatEventType = ChatEvent['type'];

/** The parsers by core event kind. */
export const EVENT_PARSERS = parserRegistry<AreaEvent>(AREAS);

/**
 * Reads one core event as a chat event, or null for anything the chat does not show
 * (unknown kinds, lifecycle the store handles elsewhere).
 */
export function chatEvent(event: SessionEvent): ChatEvent | null {
  const p = obj(event.payload) ?? {};
  const base: Base = { seq: event.seq, ts: event.ts, itemId: event.itemId ?? null };
  const kind = kindName(event);
  const parse = EVENT_PARSERS.get(kind);
  return parse ? parse({ p, base, kind, event, parent: str(p.parentToolUseId) }) : null;
}
