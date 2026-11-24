// Tool calls, subagents and the todo list (chat-structured.md 2), the input of a call
// while it streams (E3), and calls the CLI denied without asking (W2-05).

import type { Value } from '$lib/ipc/client';
import { imageRefs, structuredOf, type ImageRef, type StructuredResult } from './attachments';
import { list, num, obj, str, text } from './read';
import type { EventParser, EventParsers } from './registry';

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
  /** The 2.1.330 tools with rows of their own (E10 = P25). */
  | 'workflow'
  | 'skill'
  | 'message'
  | 'schedule'
  | 'worktree'
  | 'agents'
  | 'notify'
  | 'findings'
  /** TaskCreate, TaskUpdate, TaskList, TaskGet (P25's `task`, the subagent kind here). */
  | 'checklist'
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
  'workflow',
  'skill',
  'message',
  'schedule',
  'worktree',
  'agents',
  'notify',
  'findings',
  'checklist',
  'other',
];

/** Who denied a call without asking (`decision_reason_type`, reduced to what the row says). */
export type DenialBy = 'autoMode' | 'rule' | 'mode' | 'hook' | 'other';

/** A call the CLI denied without a card (`system/permission_denied`). */
export interface Denial {
  by: DenialBy;
  /** The deciding component's reason (hidden characters shown as tokens), or ''. */
  reason: string;
  /** The CLI's message to the model, or ''. */
  message: string;
  hiddenCharacters: boolean;
}

export function denialBy(type: string | null): DenialBy {
  switch (type) {
    case 'classifier':
      return 'autoMode';
    case 'rule':
      return 'rule';
    case 'mode':
      return 'mode';
    case 'hook':
      return 'hook';
    default:
      return 'other';
  }
}

export type TodoStatus = 'pending' | 'in_progress' | 'completed';

export interface Todo {
  /** The task tools' id (TaskCreate, W3-01c); null for a TodoWrite item. */
  id: string | null;
  content: string;
  activeForm: string;
  status: TodoStatus;
}

/** Where a checklist came from: Claude's task tools (with ids) or TodoWrite. */
export type TodoSource = 'tasks' | 'todo';

export interface ToolResult {
  text: string;
  /** Cut for storage (e.g. at 64 KiB). */
  truncated: boolean;
  bytes: number;
  /** Images the result carried, stored by hash (W2-09). */
  images?: ImageRef[];
  /** The CLI's structured output, projected and version-tagged (W2-09); null when unknown. */
  structured?: StructuredResult | null;
}

/**
 * An Agent call launched in the background (`toolCallFinished.background`): the call
 * returned at once and its subagent runs on until its task ends (`taskEnded`, CU-05).
 */
export interface BackgroundLaunch {
  status: 'async_launched' | 'remote_launched';
  /** The agent's task id (`agentId`, or `taskId` for a cloud session), when sent. */
  taskId: string | null;
}

export type ToolEvent =
  | {
      type: 'toolStarted';
      toolUseId: string;
      name: string;
      kind: ToolKind;
      input: Value;
      parent: string | null;
      mcpServer: string | null;
    }
  | {
      type: 'toolFinished';
      toolUseId: string;
      result: ToolResult;
      durationMs: number | null;
      /** Set when an Agent call only launched its subagent in the background. */
      background: BackgroundLaunch | null;
    }
  | { type: 'toolFailed'; toolUseId: string; error: string }
  | {
      /** A call's input streams (live only): its start (`started`), then the bytes so far. */
      type: 'toolInput';
      toolUseId: string;
      name: string;
      kind: ToolKind;
      bytes: number;
      started: boolean;
      mcpServer: string | null;
    }
  | {
      /** The CLI denied a call without asking (auto mode, a rule, the mode, a hook). */
      type: 'denied';
      toolUseId: string | null;
      toolName: string;
      denial: Denial;
    }
  | {
      type: 'subagentStarted' | 'subagentStopped';
      toolUseId: string;
      agentType: string;
      description: string;
    }
  | { type: 'todos'; todos: Todo[]; source: TodoSource };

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
    case 'Workflow':
      return 'workflow';
    case 'Skill':
      return 'skill';
    case 'SendMessage':
      return 'message';
    case 'ScheduleWakeup':
    case 'CronCreate':
    case 'CronDelete':
    case 'CronList':
    case 'RemoteTrigger':
      return 'schedule';
    case 'EnterWorktree':
    case 'ExitWorktree':
      return 'worktree';
    case 'ListAgents':
      return 'agents';
    case 'PushNotification':
      return 'notify';
    case 'ReportFindings':
      return 'findings';
    case 'TaskCreate':
    case 'TaskUpdate':
    case 'TaskList':
    case 'TaskGet':
      return 'checklist';
    default:
      if (name.startsWith('SendToProject')) return 'message';
      return name.startsWith('mcp__') ? 'mcp' : 'other';
  }
}

function backgroundOf(v: Value | undefined): BackgroundLaunch | null {
  const b = obj(v);
  if (!b) return null;
  const status = b.status === 'remote_launched' ? 'remote_launched' : 'async_launched';
  return { status, taskId: str(b.taskId) || null };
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
    const id = typeof t.id === 'string' && t.id.trim() !== '' ? t.id.trim().slice(0, 64) : null;
    return [{ id, content, activeForm: text(t.activeForm) || content, status: todoStatus(t.status) }];
  });
}

const subagent: EventParser<ToolEvent> = ({ p, base, kind }) => {
  const toolUseId = text(p.toolUseId);
  if (!toolUseId) return null;
  return {
    ...base,
    type: kind as 'subagentStarted' | 'subagentStopped',
    toolUseId,
    agentType: text(p.agentType),
    description: text(p.description),
  };
};

export const toolParsers: EventParsers<ToolEvent> = {
  toolCallStarted: ({ p, base, parent }) => {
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
  },
  toolCallFinished: ({ p, base, event }) => {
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
        images: imageRefs(r?.attachments, event.sessionId),
        structured: structuredOf(p.structured),
      },
      durationMs: num(p.durationMs),
      background: backgroundOf(p.background),
    };
  },
  toolCallFailed: ({ p, base }) => {
    const toolUseId = text(p.toolUseId);
    if (!toolUseId) return null;
    return { ...base, type: 'toolFailed', toolUseId, error: text(p.error) };
  },
  toolInputProgress: ({ p, base }) => {
    const toolUseId = text(p.toolUseId) || base.itemId || '';
    if (!toolUseId) return null;
    const name = text(p.name);
    return {
      ...base,
      type: 'toolInput',
      toolUseId,
      name,
      kind: toolKind(str(p.kind), name),
      bytes: num(p.bytes) ?? 0,
      started: p.started === true,
      mcpServer: str(p.mcpServer),
    };
  },
  permissionDenied: ({ p, base, event }) => {
    // Before W2-05 the kind was `other` and `reason` held the type.
    const legacy = event.kind.type === 'other';
    const reasonType = str(p.reasonType) ?? (legacy ? str(p.reason) : null);
    return {
      ...base,
      type: 'denied',
      toolUseId: str(p.toolUseId) || base.itemId || null,
      toolName: text(p.toolName) || 'Tool',
      denial: {
        by: denialBy(reasonType),
        reason: legacy ? '' : text(p.reason).trim(),
        message: text(p.message).trim(),
        hiddenCharacters: p.hiddenCharacters === true,
      },
    };
  },
  subagentStarted: subagent,
  subagentStopped: subagent,
  taskListChanged: ({ p, base }) => ({
    ...base,
    type: 'todos',
    todos: todosOf(p.todos),
    source: p.source === 'tasks' ? 'tasks' : 'todo',
  }),
};
