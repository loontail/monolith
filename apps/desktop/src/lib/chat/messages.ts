// What the line under a message says: one number of tokens a message, no breakdown. A thought says
// the CLI's estimate of it (`thinking_tokens`, kept with the block when it ended; its characters / 4
// where the CLI sent none), with "≈"; an answer the exact output of its model reply (`message_delta`);
// an agent's message, whose replies the CLI does not count, an estimate of its words, with "≈". A
// turn's end says what the whole turn wrote. Pure.

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import { formatTook } from './format';
import type { ThinkingItem } from './timeline.svelte';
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

/** "Turn 1m 56s · 4,685 tokens": what a finished turn took. */
export function spentWords(spent: Spent, t: T): string {
  const took = formatTook(spent.durationMs);
  const output = spent.usage.output;
  const parts = [took, output > 0 ? t('work.tokens', { tokens: tokenCount(output) }) : ''].filter(Boolean);
  return parts.length === 0 ? '' : t('work.turnSpent', { spent: parts.join(' · ') });
}
