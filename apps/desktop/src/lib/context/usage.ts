// What the Context panel's Usage tab shows (context-tools.md 2.5): how full the context is, where
// it goes and the tokens by model. Pure; the words come from the caller's `t`.

import type { ContextReport } from '$lib/chat/events';
import { modelName } from '$lib/chat/models';
import { CONTEXT_LOW, contextLeft } from '$lib/chat/usage';
import type { UsageTotals } from '$lib/chat/timeline.svelte';
import { kTokens, kTokens1, type ModelUsage } from '$lib/usage/tokens';
import { share, type Translate } from './format';

export interface ContextUse {
  used: number;
  window: number | null;
  /** Of the window, 0 to 100. */
  percent: number | null;
  autoCompactAt: number | null;
  /** What is left of it, 0 to 1 (`contextLeft`); null without a window. */
  left: number | null;
  /** The chat shows what is left (CH 2.12): the bar takes the attention tone. */
  low: boolean;
}

/**
 * How full the context is: the newer of the context report and the last turn's usage (tokens
 * against the turn's window). Null before either.
 */
export function contextUse(
  usage: Pick<UsageTotals, 'contextTokens' | 'contextWindow' | 'contextAt'>,
  report: { report: ContextReport; at: number } | null,
): ContextUse | null {
  const fromReport = report !== null && (usage.contextAt === null || report.at >= usage.contextAt);
  const used = fromReport ? report.report.totalTokens : usage.contextTokens;
  if (used === null) return null;
  const window =
    (fromReport ? report.report.maxTokens : null) ?? usage.contextWindow ?? report?.report.maxTokens ?? null;
  const auto =
    report?.report.autoCompactEnabled === false ? null : (report?.report.autoCompactThreshold ?? null);
  const percent = window && window > 0 ? Math.min(100, Math.round((used / window) * 100)) : null;
  const left = contextLeft(used, window, auto);
  return { used, window, percent, autoCompactAt: auto, left, low: left !== null && left <= CONTEXT_LOW };
}

/** The bar's tooltip: "42k of 200k, compacts at 167k". */
export function useTitle(use: ContextUse, t: Translate): string {
  const used = share(use.used);
  if (use.window === null) return used;
  const window = share(use.window);
  return use.autoCompactAt === null
    ? t('ctx.usage.titlePlain', { used, window })
    : t('ctx.usage.title', { used, window, at: share(use.autoCompactAt) });
}

const CATEGORY: Readonly<Record<string, Parameters<Translate>[0]>> = {
  messages: 'ctx.cat.messages',
  system_tools: 'ctx.cat.systemTools',
  system_prompt: 'ctx.cat.systemPrompt',
  memory_files: 'ctx.cat.instructions',
  skills: 'ctx.cat.skills',
  mcp_tools: 'ctx.cat.mcpTools',
  mcp_instructions: 'ctx.cat.mcpNotes',
  custom_agents: 'ctx.cat.agents',
};

export interface BarLine {
  key: string;
  name: string;
  /** 1 to 100; null: no bar. */
  percent: number;
  value: string;
  title?: string;
}

/** "Where it goes": the used kinds, most tokens first; free space, the buffer and deferred tools not. */
export function whereRows(report: ContextReport | null, t: Translate): BarLine[] {
  const rows = (report?.categories ?? []).filter((c) => c.kind === 'used' && c.tokens > 0);
  const total =
    report && report.totalTokens > 0 ? report.totalTokens : rows.reduce((n, c) => n + c.tokens, 0);
  return rows
    .sort((a, b) => b.tokens - a.tokens)
    .map((c) => {
      const key = c.id ? CATEGORY[c.id] : undefined;
      return {
        key: c.id ?? c.name,
        name: key ? t(key) : c.name,
        percent: Math.max(1, Math.min(100, Math.round((c.tokens / Math.max(1, total)) * 100))),
        value: share(c.tokens),
      };
    });
}

/** "Tokens by model": each model of the conversation, its share of the sum. */
export function modelRows(
  models: readonly { model: string; tokens: number; usage: Omit<ModelUsage, 'model'> }[],
  t: Translate,
): BarLine[] {
  const total = models.reduce((n, m) => n + m.tokens, 0);
  return models.map((m) => ({
    key: m.model,
    name: modelName(m.model) ?? m.model,
    percent: Math.max(1, Math.round((m.tokens / Math.max(1, total)) * 100)),
    value: kTokens(m.tokens),
    title: t('ctx.usage.modelTitle', {
      input: kTokens1(m.usage.input),
      output: kTokens1(m.usage.output),
      cacheRead: kTokens1(m.usage.cacheRead),
      cacheWrite: kTokens1(m.usage.cacheWrite),
    }),
  }));
}
