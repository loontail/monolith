// Usage reports: what each API response used (the main
// conversation's and the subagents'), the CLI's running totals per model, the context breakdown an
// open Usage view asked for, and the structured copy of a typed `/context` or `/usage` answer.
// Data to show only. The plan's limits are the account's (stores/limits.svelte.ts): the core keeps
// what a chat reports of them.

import type { Value } from '$lib/ipc/client';
import type { ModelUsage, Usage } from '$lib/usage/tokens';
import { list, num, obj, str, text } from './read';
import type { EventParsers } from './registry';

export interface ContextCategory {
  id: string | null;
  name: string;
  tokens: number;
  kind: 'used' | 'free' | 'buffer' | 'deferred';
}

/**
 * What the conversation's own tokens are made of (`messageBreakdown` of `get_context_usage`): the
 * CLI estimates these apart from its total, so they need not add up to the Messages row, and the
 * attachments hold lists other rows count too (`skill_listing`, `agent_listing_delta`…). The
 * attachments' names are the CLI's own words.
 */
export interface MessageBreakdown {
  toolCallTokens: number;
  toolResultTokens: number;
  attachmentTokens: number;
  assistantMessageTokens: number;
  userMessageTokens: number;
  redirectedContextTokens: number;
  unattributedTokens: number;
  /** Each tool's calls and results, most first. */
  toolCallsByType: { name: string; callTokens: number; resultTokens: number }[];
  attachmentsByType: { name: string; tokens: number }[];
}

/** Where the context goes (`get_context_usage {detail:"summary"}`, or a `/context` answer). */
export interface ContextReport {
  model: string | null;
  totalTokens: number;
  maxTokens: number | null;
  percentage: number | null;
  autoCompactThreshold: number | null;
  autoCompactEnabled: boolean | null;
  overLimit: boolean;
  categories: ContextCategory[];
  memoryFiles: { path: string; type: string; tokens: number }[];
  mcpTools: { name: string; serverName: string; tokens: number; loaded: boolean | null }[];
  mcpInstructions: { serverName: string; tokens: number }[];
  agents: {
    agentType: string;
    source: string;
    pluginId: string | null;
    path: string | null;
    tokens: number;
  }[];
  skills: {
    total: number | null;
    included: number | null;
    tokens: number | null;
    items: {
      name: string;
      source: string;
      pluginName: string | null;
      pluginId: string | null;
      path: string | null;
      tokens: number;
    }[];
  };
  /** Only the control request's answer carries it (a typed `/context` does not). */
  messageBreakdown: MessageBreakdown | null;
}

/** One row of a `/usage` answer, as the server sent it (render verbatim, in its order). */
export interface UsageLimitRow {
  kind: string;
  group: string;
  percent: number | null;
  resetsAt: number | null;
  scope: string | null;
  severity: string | null;
  active: boolean;
}

/** The structured copy of a `/usage` answer. */
export interface UsageReport {
  costUsd: number | null;
  durationMs: number | null;
  apiDurationMs: number | null;
  linesAdded: number | null;
  linesRemoved: number | null;
  /** Null when the CLI could not get the plan's usage (an API-key session). */
  limits: UsageLimitRow[] | null;
}

/** The report a `/context` or `/usage` answer carries (shown as a table). */
export type AnswerReport =
  { kind: 'context'; report: ContextReport } | { kind: 'usage'; report: UsageReport };

export type UsageEvent =
  | {
      /** An API response of the main conversation. */
      type: 'usage';
      /** The response, by its message id; without one its usage is not counted. */
      messageId: string | null;
      usage: Usage | null;
      contextTokens: number | null;
      model: string | null;
    }
  | {
      /** An API response inside a call: a subagent's, a forked skill's, a workflow's agent's. */
      type: 'agentUsage';
      toolUseId: string;
      /** The agent (its task id), when the CLI named it. */
      agentId: string | null;
      messageId: string;
      model: string | null;
      usage: Usage;
    }
  | { type: 'contextReport'; report: ContextReport };

const KINDS = ['used', 'free', 'buffer', 'deferred'] as const;
const count = (v: Value | undefined): number => Math.max(0, num(v) ?? 0);
const bool = (v: Value | undefined): boolean | null => (typeof v === 'boolean' ? v : null);
/** Seconds or milliseconds since 1970 (tolerantly), as milliseconds. */
export const ms = (v: Value | undefined): number | null => {
  const n = num(v);
  return n === null || n <= 0 ? null : n < 1e12 ? n * 1000 : n;
};

/** What one response used (`{input, output, cacheRead, cacheWrite}`); null when it does not say. */
export function usageOf(raw: Value | undefined): Usage | null {
  const u = obj(raw);
  if (!u) return null;
  return {
    input: count(u.input),
    output: count(u.output),
    cacheRead: count(u.cacheRead),
    cacheWrite: count(u.cacheWrite),
  };
}

/** The CLI's running totals per model (`modelUsage` of a turn's end); null without any. */
export function modelUsageOf(raw: Value | undefined): ModelUsage[] | null {
  const rows = list(raw).flatMap((v): ModelUsage[] => {
    const row = obj(v);
    const model = str(row?.model);
    if (!row || !model) return [];
    return [
      {
        model,
        input: count(row.inputTokens),
        output: count(row.outputTokens),
        cacheRead: count(row.cacheReadTokens),
        cacheWrite: count(row.cacheWriteTokens),
      },
    ];
  });
  return rows.length > 0 ? rows : null;
}

/** The context breakdown of `contextUsageReported` or an answer's `contextReport`. */
export function contextReportOf(raw: Value | undefined): ContextReport | null {
  const p = obj(raw);
  if (!p) return null;
  const skills = obj(p.skills) ?? {};
  return {
    model: str(p.model),
    totalTokens: count(p.totalTokens),
    maxTokens: num(p.maxTokens),
    percentage: num(p.percentage),
    autoCompactThreshold: num(p.autoCompactThreshold),
    autoCompactEnabled: bool(p.autoCompactEnabled),
    overLimit: p.overLimit === true,
    categories: list(p.categories).flatMap((raw) => {
      const c = obj(raw);
      if (!c) return [];
      const kind = KINDS.find((k) => k === c.kind) ?? 'used';
      return [{ id: str(c.id), name: text(c.name), tokens: count(c.tokens), kind }];
    }),
    memoryFiles: list(p.memoryFiles).flatMap((raw) => {
      const f = obj(raw);
      return f ? [{ path: text(f.path), type: text(f.type), tokens: count(f.tokens) }] : [];
    }),
    mcpTools: list(p.mcpTools).flatMap((raw) => {
      const t = obj(raw);
      return t
        ? [
            {
              name: text(t.name),
              serverName: text(t.serverName),
              tokens: count(t.tokens),
              loaded: bool(t.loaded),
            },
          ]
        : [];
    }),
    mcpInstructions: list(p.mcpInstructions).flatMap((raw) => {
      const i = obj(raw);
      return i ? [{ serverName: text(i.serverName), tokens: count(i.tokens) }] : [];
    }),
    agents: list(p.agents).flatMap((raw) => {
      const a = obj(raw);
      return a
        ? [
            {
              agentType: text(a.agentType),
              source: text(a.source),
              pluginId: str(a.pluginId),
              path: str(a.path),
              tokens: count(a.tokens),
            },
          ]
        : [];
    }),
    skills: {
      total: num(skills.total),
      included: num(skills.included),
      tokens: num(skills.tokens),
      items: list(skills.items).flatMap((raw) => {
        const k = obj(raw);
        return k
          ? [
              {
                name: text(k.name),
                source: text(k.source),
                pluginName: str(k.pluginName),
                pluginId: str(k.pluginId),
                path: str(k.path),
                tokens: count(k.tokens),
              },
            ]
          : [];
      }),
    },
    messageBreakdown: messageBreakdownOf(p.messageBreakdown),
  };
}

function messageBreakdownOf(raw: Value | undefined): MessageBreakdown | null {
  const b = obj(raw);
  if (!b) return null;
  return {
    toolCallTokens: count(b.toolCallTokens),
    toolResultTokens: count(b.toolResultTokens),
    attachmentTokens: count(b.attachmentTokens),
    assistantMessageTokens: count(b.assistantMessageTokens),
    userMessageTokens: count(b.userMessageTokens),
    redirectedContextTokens: count(b.redirectedContextTokens),
    unattributedTokens: count(b.unattributedTokens),
    toolCallsByType: list(b.toolCallsByType).flatMap((raw) => {
      const t = obj(raw);
      return t
        ? [{ name: text(t.name), callTokens: count(t.callTokens), resultTokens: count(t.resultTokens) }]
        : [];
    }),
    attachmentsByType: list(b.attachmentsByType).flatMap((raw) => {
      const a = obj(raw);
      return a ? [{ name: text(a.name), tokens: count(a.tokens) }] : [];
    }),
  };
}

/** The structured copy of a `/usage` answer (`usageReport`). */
export function usageReportOf(raw: Value | undefined): UsageReport | null {
  const p = obj(raw);
  if (!p) return null;
  const session = obj(p.session) ?? {};
  return {
    costUsd: num(session.costUsd),
    durationMs: num(session.durationMs),
    apiDurationMs: num(session.apiDurationMs),
    linesAdded: num(session.linesAdded),
    linesRemoved: num(session.linesRemoved),
    limits: Array.isArray(p.limits)
      ? p.limits.flatMap((raw) => {
          const r = obj(raw);
          if (!r) return [];
          return [
            {
              kind: text(r.kind),
              group: text(r.group),
              percent: num(r.percent),
              resetsAt: ms(r.resetsAt),
              scope: str(r.scope),
              severity: str(r.severity),
              active: r.active === true,
            },
          ];
        })
      : null,
  };
}

/** The report an `agentText` carries, if any. */
export function answerReportOf(p: Record<string, Value>): AnswerReport | null {
  const context = contextReportOf(p.contextReport);
  if (context) return { kind: 'context', report: context };
  const usage = usageReportOf(p.usageReport);
  return usage ? { kind: 'usage', report: usage } : null;
}

/** A utilization as 0-100 (a fraction is scaled; a little over 1 while usage credits cover the rest). */
export const usageParsers: EventParsers<UsageEvent> = {
  usageUpdated: ({ p, base }) => ({
    ...base,
    type: 'usage',
    messageId: str(p.messageId) || null,
    usage: usageOf(p.usage),
    contextTokens: num(p.contextTokens),
    model: str(p.model),
  }),
  agentUsage: ({ p, base }) => {
    const toolUseId = str(p.toolUseId);
    const messageId = str(p.messageId);
    const usage = usageOf(p.usage);
    if (!toolUseId || !messageId || !usage) return null;
    return {
      ...base,
      type: 'agentUsage',
      toolUseId,
      agentId: str(p.agentId) || null,
      messageId,
      model: str(p.model) || null,
      usage,
    };
  },
  contextUsageReported: ({ p, base }) => {
    const report = contextReportOf(p);
    return report ? { ...base, type: 'contextReport', report } : null;
  },
};
