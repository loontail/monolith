// The event contract of the structured transport (docs/design/chat-structured.md 2), read
// from core events. This is the one place that knows event kind names and payload field
// names: a rename in the transport is a change here only. Parsing is tolerant (brief
// 12.3): a missing field gets a neutral value, an unknown kind is dropped, nothing throws.
// Everything here is data to show; nothing in an event ever authorizes an action
// (constraint 11).

import type { Value } from '$lib/ipc/client';
import type {
  ChatOptions,
  EffectiveSettings,
  Effort,
  InteractionRequest,
  ModelInfo,
  PermissionMode,
  SessionEvent,
  SessionStatus,
} from '$lib/runtime/types';
import { PERMISSION_MODES } from '$lib/runtime/types';
import { effectiveOf, isEffort, modelsOf } from '../models';

/** A chat's state as the UI shows it (chat-structured.md 5). */
export type ChatState = 'starting' | 'idle' | 'working' | 'needsYou' | 'error' | 'exited';

export type ToolKind =
  | 'read'
  | 'edit'
  | 'write'
  | 'bash'
  | 'search'
  | 'web'
  | 'task'
  | 'todo'
  | 'plan'
  | 'question'
  | 'mcp'
  | 'other';

const TOOL_KINDS: readonly ToolKind[] = [
  'read',
  'edit',
  'write',
  'bash',
  'search',
  'web',
  'task',
  'todo',
  'plan',
  'question',
  'mcp',
  'other',
];

export interface MessageAttachment {
  kind: 'image' | 'file';
  name: string;
  mediaType: string;
}

export type TodoStatus = 'pending' | 'in_progress' | 'completed';

export interface Todo {
  content: string;
  activeForm: string;
  status: TodoStatus;
}

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Of the output, thinking (0 when the CLI gives no breakdown). */
  thinking: number;
}

export interface ToolResult {
  text: string;
  /** Cut for storage (e.g. at 64 KiB). */
  truncated: boolean;
  bytes: number;
}

export interface McpServer {
  name: string;
  status: string;
}

export interface RateLimit {
  /** e.g. "five_hour", "seven_day". */
  window: string;
  usedPercent: number | null;
  resetsAt: number | null;
}

interface Base {
  seq: number;
  ts: number;
  itemId: string | null;
}

export type ChatEvent = Base &
  (
    | {
        type: 'init';
        vendorSessionId: string | null;
        model: string | null;
        permissionMode: string | null;
        cwd: string | null;
        tools: string[];
        slashCommands: string[];
        mcpServers: McpServer[];
        apiKeySource: string | null;
        effort: string | null;
      }
    | { type: 'status'; state: ChatState; reason: string | null }
    | {
        type: 'userPrompt';
        text: string;
        attachments: MessageAttachment[];
        /** Sent while a turn ran or a card was open: the CLI takes it after its current step. */
        queued: boolean;
      }
    | {
        type: 'textDelta' | 'thinkingDelta';
        messageId: string;
        blockIndex: number;
        delta: string;
        parent: string | null;
      }
    | { type: 'text'; messageId: string; blockIndex: number; text: string; parent: string | null }
    | {
        type: 'thinking';
        messageId: string;
        blockIndex: number;
        text: string;
        redacted: boolean;
        parent: string | null;
      }
    | {
        type: 'toolStarted';
        toolUseId: string;
        name: string;
        kind: ToolKind;
        input: Value;
        parent: string | null;
        mcpServer: string | null;
      }
    | { type: 'toolFinished'; toolUseId: string; result: ToolResult; durationMs: number | null }
    | { type: 'toolFailed'; toolUseId: string; error: string }
    | {
        type: 'subagentStarted' | 'subagentStopped';
        toolUseId: string;
        agentType: string;
        description: string;
      }
    | { type: 'todos'; todos: Todo[] }
    | {
        type: 'turnCompleted';
        durationMs: number | null;
        numTurns: number | null;
        /** This turn's cost (an API-equivalent estimate); null when it is not known. */
        costUsd: number | null;
        /** The CLI's running total for the conversation. */
        totalCostUsd: number | null;
        usage: TokenUsage;
        contextTokens: number | null;
      }
    | { type: 'turnFailed'; subtype: string; message: string; interrupted: boolean }
    | { type: 'cardOpened'; request: InteractionRequest }
    | { type: 'cardAnswered'; requestId: string; optionId: string | null }
    | { type: 'cardClosed'; requestId: string; reason: string | null }
    | { type: 'compaction'; phase: 'started' | 'finished'; trigger: string | null }
    | { type: 'usage'; contextTokens: number | null; contextPercent: number | null; costUsd: number | null }
    | { type: 'rateLimits'; limits: RateLimit[] }
    | { type: 'warning'; code: string; message: string | null }
    | { type: 'processStarted' }
    | {
        type: 'processExited';
        exitCode: number | null;
        stopRequested: boolean;
        idleExit: boolean;
        /** A cleaned excerpt of what the CLI printed, for an unexpected exit. */
        error: string | null;
      }
    | { type: 'commands'; commands: SlashCommand[] }
    | { type: 'modelChanged'; model: string | null }
    | { type: 'modeChanged'; permissionMode: string | null }
    | { type: 'apiRetry'; attempt: number | null; maxRetries: number | null }
    | {
        /** A thinking block began (`started`), or the CLI's running token estimate for it (live only). */
        type: 'thinkingProgress';
        messageId: string | null;
        blockIndex: number | null;
        estimatedTokens: number;
        started: boolean;
      }
    | { type: 'outputProgress'; messageId: string; outputTokens: number }
    | { type: 'models'; models: ModelInfo[] }
    | { type: 'settingsReported'; effective: EffectiveSettings }
    | {
        type: 'effortChanged';
        effort: Effort | null;
        ultracode: boolean;
        applied: 'now' | 'nextStart';
        effective: EffectiveSettings | null;
      }
    | { type: 'replayDone'; lastSeq: number; running: boolean; options: ChatOptions | null }
  );

/** A slash command the CLI offers (from `initialize` or `system/commands_changed`). */
export interface SlashCommand {
  name: string;
  description: string | null;
  argumentHint: string | null;
}

export type ChatEventType = ChatEvent['type'];

type Obj = Record<string, Value>;
const obj = (v: Value | undefined): Obj | null =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v) ? v : null;
const str = (v: Value | undefined): string | null => (typeof v === 'string' ? v : null);
const text = (v: Value | undefined): string => (typeof v === 'string' ? v : '');
const num = (v: Value | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const list = (v: Value | undefined): Value[] => (Array.isArray(v) ? v : []);
const strings = (v: Value | undefined): string[] =>
  list(v).flatMap((x) => {
    if (typeof x === 'string') return [x];
    const name = str(obj(x)?.name);
    return name ? [name] : [];
  });

/** The kind name of a core event: a variant, or the name inside `other`. */
export function kindName(event: Pick<SessionEvent, 'kind'>): string {
  return event.kind.type === 'other' ? event.kind.value : event.kind.type;
}

/** The state of a `statusChanged` payload: the spec's `{state}`, or a stored SessionStatus. */
export function stateOf(p: Obj): ChatState | null {
  const raw = str(p.state) ?? str(obj(p.status)?.state);
  return raw ? chatStateOf(raw) : null;
}

/** Any status word (the spec's ChatState, or the stored SessionStatus states) as a ChatState. */
export function chatStateOf(state: string): ChatState | null {
  switch (state) {
    case 'starting':
    case 'idle':
    case 'working':
    case 'needsYou':
    case 'error':
    case 'exited':
      return state;
    case 'blocked':
      return 'needsYou';
    case 'background':
      return 'working';
    case 'failed':
      return 'error';
    default:
      return null;
  }
}

/** The stored status the sidebar keeps for a ChatState (between list reloads). */
export function storedStatus(state: ChatState): SessionStatus {
  switch (state) {
    case 'needsYou':
      return { state: 'blocked', kind: 'permission' };
    case 'error':
      return { state: 'failed' };
    default:
      return { state };
  }
}

function toolKind(raw: string | null, name: string): ToolKind {
  if (raw && TOOL_KINDS.includes(raw as ToolKind)) return raw as ToolKind;
  // Older transports send no kind: the documented tool names.
  switch (name) {
    case 'Read':
    case 'NotebookRead':
      return 'read';
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return 'edit';
    case 'Write':
      return 'write';
    case 'Bash':
    case 'PowerShell':
      return 'bash';
    case 'Grep':
    case 'Glob':
    case 'LS':
      return 'search';
    case 'WebFetch':
    case 'WebSearch':
      return 'web';
    case 'Task':
    case 'Agent':
      return 'task';
    case 'TodoWrite':
      return 'todo';
    case 'ExitPlanMode':
      return 'plan';
    case 'AskUserQuestion':
      return 'question';
    default:
      return name.startsWith('mcp__') ? 'mcp' : 'other';
  }
}

function todoStatus(v: Value | undefined): TodoStatus {
  return v === 'completed' || v === 'in_progress' ? v : 'pending';
}

export function todosOf(v: Value | undefined): Todo[] {
  return list(v).flatMap((raw) => {
    const t = obj(raw);
    if (!t) return [];
    const content = text(t.content);
    if (!content) return [];
    return [{ content, activeForm: text(t.activeForm) || content, status: todoStatus(t.status) }];
  });
}

/** Stored chat options (the `replayDone` marker), read tolerantly. */
export function optionsOf(v: Value | undefined): ChatOptions | null {
  const o = obj(v);
  if (!o) return null;
  const mode = str(o.permissionMode);
  return {
    model: str(o.model),
    permissionMode: PERMISSION_MODES.includes(mode as PermissionMode) ? (mode as PermissionMode) : null,
    effort: isEffort(o.effort) ? o.effort : null,
    ultracode: typeof o.ultracode === 'boolean' ? o.ultracode : null,
  };
}

function attachments(v: Value | undefined): MessageAttachment[] {
  return list(v).flatMap((raw) => {
    const a = obj(raw);
    if (!a) return [];
    return [
      {
        kind: a.kind === 'image' ? 'image' : 'file',
        name: text(a.name),
        mediaType: text(a.mediaType),
      },
    ];
  });
}

function isRequest(v: Value | undefined): boolean {
  const r = obj(v);
  return !!r && typeof r.id === 'string' && typeof r.sessionId === 'string' && Array.isArray(r.options);
}

function rateLimits(v: Value | undefined): RateLimit[] {
  const out: RateLimit[] = [];
  const add = (window: string, raw: Value | undefined) => {
    const r = obj(raw);
    if (!r) return;
    out.push({
      window: str(r.window) ?? window,
      usedPercent: num(r.usedPercent) ?? num(r.used_percentage) ?? num(r.utilization),
      resetsAt: num(r.resetsAt) ?? num(r.resets_at),
    });
  };
  if (Array.isArray(v)) v.forEach((r, i) => add(String(i), r));
  else for (const [window, raw] of Object.entries(obj(v) ?? {})) add(window, raw);
  return out;
}

/**
 * Reads one core event as a chat event, or null for anything the chat does not show
 * (unknown kinds, lifecycle the store handles elsewhere).
 */
export function chatEvent(event: SessionEvent): ChatEvent | null {
  const p = obj(event.payload) ?? {};
  const base: Base = { seq: event.seq, ts: event.ts, itemId: event.itemId ?? null };
  const parent = str(p.parentToolUseId);
  switch (kindName(event)) {
    case 'vendorSessionStarted':
      return {
        ...base,
        type: 'init',
        vendorSessionId: str(p.vendorSessionId),
        model: str(p.model),
        permissionMode: str(p.permissionMode),
        cwd: str(p.cwd),
        tools: strings(p.tools),
        slashCommands: strings(p.slashCommands),
        mcpServers: list(p.mcpServers).flatMap((raw) => {
          const s = obj(raw);
          return s && str(s.name) ? [{ name: text(s.name), status: text(s.status) }] : [];
        }),
        apiKeySource: str(p.apiKeySource),
        effort: str(p.effort),
      };
    case 'statusChanged': {
      const state = stateOf(p);
      return state ? { ...base, type: 'status', state, reason: str(p.reason) } : null;
    }
    case 'userPrompt':
      return {
        ...base,
        type: 'userPrompt',
        text: text(p.text) || text(p.prompt),
        attachments: attachments(p.attachments),
        queued: p.queued === true,
      };
    case 'agentTextDelta':
    case 'agentThinkingDelta':
      return {
        ...base,
        type: kindName(event) === 'agentTextDelta' ? 'textDelta' : 'thinkingDelta',
        messageId: text(p.messageId),
        blockIndex: num(p.blockIndex) ?? 0,
        delta: text(p.delta),
        parent,
      };
    case 'agentText':
      return {
        ...base,
        type: 'text',
        messageId: text(p.messageId) || `seq-${event.seq}`,
        blockIndex: num(p.blockIndex) ?? 0,
        text: text(p.text),
        parent,
      };
    case 'agentThinking':
      return {
        ...base,
        type: 'thinking',
        messageId: text(p.messageId) || `seq-${event.seq}`,
        blockIndex: num(p.blockIndex) ?? 0,
        text: text(p.text),
        redacted: p.redacted === true,
        parent,
      };
    case 'toolCallStarted': {
      const name = text(p.name) || text(p.toolName) || 'Tool';
      const toolUseId = text(p.toolUseId);
      if (!toolUseId) return null;
      return {
        ...base,
        type: 'toolStarted',
        toolUseId,
        name,
        kind: toolKind(str(p.kind), name),
        input: p.input ?? p.toolInput ?? null,
        parent,
        mcpServer: str(p.mcpServer) ?? str(obj(p.mcpServer)?.name),
      };
    }
    case 'toolCallFinished': {
      const toolUseId = text(p.toolUseId);
      if (!toolUseId) return null;
      const r = obj(p.result);
      const resultText = r ? text(r.text) : text(p.result);
      return {
        ...base,
        type: 'toolFinished',
        toolUseId,
        result: {
          text: resultText,
          truncated: r?.truncated === true,
          bytes: num(r?.bytes) ?? resultText.length,
        },
        durationMs: num(p.durationMs),
      };
    }
    case 'toolCallFailed': {
      const toolUseId = text(p.toolUseId);
      if (!toolUseId) return null;
      return { ...base, type: 'toolFailed', toolUseId, error: text(p.error) };
    }
    case 'subagentStarted':
    case 'subagentStopped': {
      const toolUseId = text(p.toolUseId);
      if (!toolUseId) return null;
      return {
        ...base,
        type: kindName(event) as 'subagentStarted' | 'subagentStopped',
        toolUseId,
        agentType: text(p.agentType),
        description: text(p.description),
      };
    }
    case 'taskListChanged':
      return { ...base, type: 'todos', todos: todosOf(p.todos) };
    case 'turnCompleted': {
      const u = obj(p.usage) ?? {};
      return {
        ...base,
        type: 'turnCompleted',
        durationMs: num(p.durationMs),
        numTurns: num(p.numTurns),
        costUsd: num(p.costUsd),
        totalCostUsd: num(p.totalCostUsd),
        usage: {
          input: num(u.input) ?? 0,
          output: num(u.output) ?? 0,
          cacheRead: num(u.cacheRead) ?? 0,
          cacheWrite: num(u.cacheWrite) ?? 0,
          thinking: num(u.thinking) ?? 0,
        },
        contextTokens: num(p.contextTokens),
      };
    }
    case 'turnFailed':
      return {
        ...base,
        type: 'turnFailed',
        subtype: text(p.subtype) || 'error',
        message: text(p.message) || text(p.error),
        interrupted: p.interrupted === true,
      };
    case 'interactionOpened':
      return isRequest(p.request)
        ? { ...base, type: 'cardOpened', request: p.request as unknown as InteractionRequest }
        : null;
    case 'interactionAnswered': {
      const requestId = str(p.requestId);
      return requestId ? { ...base, type: 'cardAnswered', requestId, optionId: str(p.optionId) } : null;
    }
    case 'interactionClosed': {
      const requestId = str(p.requestId);
      return requestId ? { ...base, type: 'cardClosed', requestId, reason: str(p.reason) } : null;
    }
    case 'compactionStarted':
    case 'compactionFinished':
      return {
        ...base,
        type: 'compaction',
        phase: kindName(event) === 'compactionStarted' ? 'started' : 'finished',
        trigger: str(p.trigger),
      };
    case 'usageUpdated':
      return {
        ...base,
        type: 'usage',
        contextTokens: num(p.contextTokens) ?? num(obj(p.usage)?.contextTokens),
        contextPercent: num(p.contextPercent) ?? num(obj(p.contextWindow)?.usedPercentage),
        costUsd: num(p.costUsd) ?? num(obj(p.cost)?.totalCostUsd),
      };
    case 'rateLimitUpdated': {
      // One window per event (`rateLimitType`, `utilization`, `resetsAt`), or a list.
      const one = str(p.rateLimitType);
      const limits = rateLimits(p.rateLimits);
      if (one) {
        const used = num(p.utilization);
        limits.push({
          window: one,
          usedPercent: used === null ? null : used <= 1 ? used * 100 : used,
          resetsAt: num(p.resetsAt),
        });
      }
      return { ...base, type: 'rateLimits', limits };
    }
    case 'warning':
      return {
        ...base,
        itemId: base.itemId ?? str(p.itemId),
        type: 'warning',
        code: text(p.code) || 'other',
        message: str(p.message),
      };
    case 'processStarted':
      return { ...base, type: 'processStarted' };
    case 'processExited':
      return {
        ...base,
        type: 'processExited',
        exitCode: num(p.exitCode),
        stopRequested: p.stopRequested === true,
        idleExit: p.idleExit === true,
        error: str(p.error),
      };
    case 'commandsChanged':
      return {
        ...base,
        type: 'commands',
        commands: list(p.commands).flatMap((raw) => {
          if (typeof raw === 'string') return [{ name: raw, description: null, argumentHint: null }];
          const c = obj(raw);
          const name = str(c?.name);
          return name ? [{ name, description: str(c?.description), argumentHint: str(c?.argumentHint) }] : [];
        }),
      };
    case 'modelChanged':
      return { ...base, type: 'modelChanged', model: str(p.model) };
    case 'permissionModeChanged':
      return { ...base, type: 'modeChanged', permissionMode: str(p.permissionMode) };
    case 'apiRetry':
      return { ...base, type: 'apiRetry', attempt: num(p.attempt), maxRetries: num(p.maxRetries) };
    case 'agentThinkingProgress':
      return {
        ...base,
        type: 'thinkingProgress',
        messageId: str(p.messageId),
        blockIndex: num(p.blockIndex),
        estimatedTokens: num(p.estimatedTokens) ?? 0,
        started: p.started === true,
      };
    case 'outputProgress': {
      const tokens = num(p.outputTokens);
      return tokens === null
        ? null
        : {
            ...base,
            type: 'outputProgress',
            messageId: text(p.messageId) || 'message',
            outputTokens: tokens,
          };
    }
    case 'modelsChanged':
      return { ...base, type: 'models', models: modelsOf(p.models) };
    case 'settingsReported': {
      const effective = effectiveOf(p);
      return effective ? { ...base, type: 'settingsReported', effective } : null;
    }
    case 'effortChanged':
      return {
        ...base,
        type: 'effortChanged',
        effort: isEffort(p.effort) ? p.effort : null,
        ultracode: p.ultracode === true,
        applied: p.applied === 'now' ? 'now' : 'nextStart',
        effective: effectiveOf(p.effective),
      };
    case 'replayDone':
      return {
        ...base,
        type: 'replayDone',
        lastSeq: num(p.lastSeq) ?? 0,
        running: p.running === true,
        options: optionsOf(p.options),
      };
    default:
      return null;
  }
}
