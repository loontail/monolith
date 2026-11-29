// What the Context panel's Usage tab shows: how full the context is, where
// it goes and the tokens by model; and the composer's figure of it. Pure; the words come from the
// caller's `t`.

import type { ContextReport } from '$lib/chat/events';
import { modelName } from '$lib/chat/models';
import { CONTEXT_LOW, contextLeft } from '$lib/chat/usage';
import type { UsageTotals } from '$lib/chat/timeline.svelte';
import { kTokens, kTokens1, type ModelUsage, type Usage } from '$lib/usage/tokens';
import { share, type Translate } from './format';

export interface ContextUse {
  used: number;
  window: number | null;
  /** Of the window, 0 to 100. */
  percent: number | null;
  autoCompactAt: number | null;
  /** What is left of it, 0 to 1 (`contextLeft`); null without a window. */
  left: number | null;
  /** The chat shows what is left: the bar takes the attention tone. */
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

/** A count of the composer's figure; "0" for none. */
const count = (n: number): string => kTokens(n) || '0';

/**
 * The composer's figure of the context in its two parts: "38k" and "/ 200k" ("38k" alone without a
 * window); in a narrow composer the share used ("19%"). Low, it is the same figure in amber; what
 * is left leads its tooltip.
 */
export function meterParts(use: ContextUse, short: boolean, t: Translate): { lead: string; rest: string } {
  if (use.window === null || use.percent === null) return { lead: count(use.used), rest: '' };
  return short
    ? { lead: t('composer.context.percent', { percent: use.percent }), rest: '' }
    : { lead: count(use.used), rest: t('composer.context.of', { window: count(use.window) }) };
}

/** The composer's figure as one line: "38k / 200k", "38k", "19%". */
export function meterWords(use: ContextUse, short: boolean, t: Translate): string {
  const { lead, rest } = meterParts(use, short, t);
  return rest ? `${lead} ${rest}` : lead;
}

/** What a conversation's models used, together. */
export function usageOf(models: readonly { usage: Usage }[]): Usage {
  const out = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const { usage } of models) {
    out.input += usage.input;
    out.output += usage.output;
    out.cacheRead += usage.cacheRead;
    out.cacheWrite += usage.cacheWrite;
  }
  return out;
}

/** What the composer's figure says in its tooltip, line by line. */
export interface MeterCard {
  /** "66% used"; while it is low, what is left ("12% context left"). Null without a window. */
  share: string | null;
  /** "662k of 1M", or "42k" without a window. */
  figure: string;
  /** "compacts at 835k", once a context report said it. */
  compacts: string | null;
  /** The chat's tokens (each once) and what they are made of, once it has any. */
  tokens: readonly { name: string; value: string }[];
}

/**
 * What the composer figure's tooltip says: how full the context is (what is left while it is low), the
 * point where it compacts once a report said it, and the chat's tokens with what they are made of.
 */
export function meterCard(
  use: ContextUse,
  low: boolean,
  chat: { total: number; usage: Usage },
  t: Translate,
): MeterCard {
  const window = use.window;
  const at = use.autoCompactAt;
  const u = chat.usage;
  let lead: string | null = null;
  if (low) lead = t('composer.contextLeft', { percent: Math.round((use.left ?? 0) * 100) });
  else if (use.percent !== null) lead = t('composer.context.used', { percent: use.percent });
  return {
    share: lead,
    figure:
      window === null
        ? share(use.used)
        : t('composer.context.ofWindow', { used: share(use.used), window: share(window) }),
    compacts: at === null ? null : t('composer.context.compactsAt', { at: share(at) }),
    tokens:
      chat.total > 0
        ? [
            {
              name: t('composer.context.chat'),
              value: t('composer.context.chatTokens', { total: kTokens1(chat.total) }),
            },
            { name: t('composer.context.io'), value: `${kTokens1(u.input)} · ${kTokens1(u.output)}` },
            {
              name: t('composer.context.cache'),
              value: `${kTokens1(u.cacheRead)} · ${kTokens1(u.cacheWrite)}`,
            },
          ]
        : [],
  };
}

/**
 * The figure's tooltip, a line each: "Context · 21% used", "42k of 200k · compacts at 167k", then
 * the chat's tokens ("This chat: 214k tokens", …).
 */
export function meterTip(card: MeterCard, t: Translate): string {
  return [
    [t('composer.context.title'), card.share].filter(Boolean).join(' · '),
    [card.figure, card.compacts].filter(Boolean).join(' · '),
    ...card.tokens.map((row) => `${row.name}: ${row.value}`),
  ].join('\n');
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
