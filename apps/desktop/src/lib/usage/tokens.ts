// Tokens as Monolith counts and writes them. A
// token counts once: what a response read as input, what it wrote to the cache and what it
// answered; a cache read repeats what was written before. An agent shows the CLI's own
// `total_tokens`, the same sum plus what its first request read from a warm cache. Pure
// functions; a chat's tokens are in chatTokens.svelte.ts.

/** What API responses used, as the providers report it. */
export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** One model's row of a `modelUsage`: the running totals of a conversation. */
export interface ModelUsage extends Usage {
  model: string;
}

/** Each token once. */
export function countOnce(u: Pick<Usage, 'input' | 'output' | 'cacheWrite'>): number {
  return u.input + u.cacheWrite + u.output;
}

/** What the request of a response held: its input with the cache. */
export function contextOf(u: Pick<Usage, 'input' | 'cacheRead' | 'cacheWrite'>): number {
  return u.input + u.cacheRead + u.cacheWrite;
}

/**
 * A count of tokens as Monolith writes it wherever the chat shows one: "640", "1k", "3.4k",
 * "187k", "1m", "1.2m", "12m"; one decimal under ten of a unit, none above it, and below a
 * thousand the count itself. Empty for an unknown one.
 */
export function shortTokens(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return '';
  if (Math.round(n) < 1000) return String(Math.round(n));
  const tenths = Math.round(n / 100);
  if (tenths < 100) return `${tenths / 10}k`;
  const k = Math.round(n / 1000);
  if (k < 1000) return `${k}k`;
  const millionTenths = Math.round(n / 100_000);
  return millionTenths < 100 ? `${millionTenths / 10}m` : `${Math.round(n / 1_000_000)}m`;
}

/** A count in a list, as `shortTokens` writes it; empty for none. */
export function kTokens(n: number | null | undefined): string {
  return typeof n === 'number' && n > 0 ? shortTokens(n) : '';
}

/** What the responses of one call say about its agent (`agentUsage`), when no total came yet. */
export interface AgentUsage {
  /** The model of its last response that named one. */
  model: string | null;
  /** What its last request held, and its output so far. */
  context: number;
  output: number;
  /** The response counted last: reported again, its new figures replace the old ones. */
  last: { messageId: string; output: number };
}

/** An agent's usage with one more response of it. */
export function agentResponse(
  known: AgentUsage | undefined,
  messageId: string,
  model: string | null,
  usage: Usage,
): AgentUsage {
  const before = known?.last.messageId === messageId ? known.last.output : 0;
  return {
    model: model ?? known?.model ?? null,
    context: contextOf(usage),
    output: (known?.output ?? 0) - before + usage.output,
    last: { messageId, output: usage.output },
  };
}

const some = (n: number | null | undefined): number | null => (typeof n === 'number' && n > 0 ? n : null);

/**
 * An agent's tokens, or null while nothing is known. Once it ended, the CLI's final count, else
 * its call's `totalTokens`; while it runs, and when its end said neither, the larger of the
 * CLI's last count (`taskProgress`, which a reload loses) and what its responses add up to.
 */
export function agentTokens(facts: {
  /** The CLI's `total_tokens` at its end (`taskEnded`); none while it runs. */
  final?: number | null;
  /** A foreground call's `structured.totalTokens`. */
  total?: number | null;
  /** The CLI's `total_tokens` so far (`taskProgress`). */
  progress?: number | null;
  usage?: AgentUsage | null;
}): number | null {
  const responses = facts.usage ? facts.usage.context + facts.usage.output : 0;
  return some(facts.final) ?? some(facts.total) ?? some(Math.max(facts.progress ?? 0, responses));
}
