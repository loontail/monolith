// What the line under a message and a turn's line of work say: one number of tokens, no breakdown.
// A thought says the CLI's estimate of it (`thinking_tokens`, kept with the block when it ended; its
// characters / 4 where the CLI sent none), with "≈"; an answer the exact output of its model reply
// (`message_delta`); an agent's message, whose replies the CLI does not count, an estimate of its
// words, with "≈". A turn's line says what the whole turn took and wrote. Pure.

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import { formatSpan, formatStamp, formatTook } from './format';
import type { TextItem, ThinkingItem } from './timeline.svelte';
import type { Spent } from './turns';

type T = (key: MessageKey, params?: Params) => string;

/** Characters per token of an estimate (as the CLI's own spinner counts text). */
const CHARS_PER_TOKEN = 4;

/** A count as the transcript writes it: "1,104". */
export const tokenCount = (n: number): string => Math.round(n).toLocaleString('en-US');

/** The estimate of a text's tokens by its length; null for no text. */
export function textTokens(text: string): number | null {
  const chars = text.trim().length;
  return chars === 0 ? null : Math.max(1, Math.round(chars / CHARS_PER_TOKEN));
}

/** A thought's tokens: the CLI's estimate, else its words'; null when nothing says it. */
export function thoughtTokens(item: ThinkingItem): number | null {
  if (item.estimate !== null && item.estimate > 0) return item.estimate;
  return item.readable ? textTokens(item.text) : null;
}

/**
 * What the line under a text says: its reply's exact output when it is that reply's last text, and
 * when it came ("1,104 tokens · 19:28"). An agent's (`agentStart` given): an estimate of its words
 * and when it came, from the agent's start. Nothing while it streams.
 */
export function answerMeta(
  item: TextItem,
  tokens: number | null,
  agentStart: number | null | undefined,
  t: T,
): string {
  if (item.streaming) return '';
  if (agentStart !== undefined) {
    const about = item.report ? null : textTokens(item.text);
    const at = agentStart === null ? '' : formatSpan(Math.max(0, item.startedAt - agentStart));
    return [about === null ? '' : t('work.tokensAbout', { tokens: tokenCount(about) }), at]
      .filter(Boolean)
      .join(' · ');
  }
  return [
    tokens === null ? '' : t('work.tokens', { tokens: tokenCount(tokens) }),
    formatStamp(item.startedAt),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** "1m 34s · 6,000 tokens": what a finished turn took and wrote. */
export function spentWords(spent: Spent, t: T): string {
  const output = spent.usage.output;
  return [formatTook(spent.durationMs), output > 0 ? t('work.tokens', { tokens: tokenCount(output) }) : '']
    .filter(Boolean)
    .join(' · ');
}
