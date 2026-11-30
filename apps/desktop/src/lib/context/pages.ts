// The pages of the Context panel and what its home and the pages of the context's consumers show:
// which page leads back to which, the head of a consumer's page (its tokens, its share of the
// window), and the rows of each consumer as the CLI's context report has them. Pure; the words come
// from the caller's `t`.

import type { ContextReport, MessageBreakdown } from '$lib/chat/events';
import { share, type Translate } from './format';

/** The consumers of the context with a page under Usage, by the CLI's category ids. */
export const CONSUMERS = [
  'messages',
  'system_tools',
  'system_prompt',
  'memory_files',
  'skills',
  'mcp_tools',
  'mcp_instructions',
  'custom_agents',
] as const;
export type Consumer = (typeof CONSUMERS)[number];

export function isConsumer(id: string | null | undefined): id is Consumer {
  return (CONSUMERS as readonly (string | null | undefined)[]).includes(id);
}

/** The panel's pages: its home, the four it opens, and a consumer's page under Usage. */
export type ContextPage = 'home' | 'usage' | 'loaded' | 'log' | 'session' | `usage:${Consumer}`;

const OWN_PAGES: readonly string[] = ['home', 'usage', 'loaded', 'log', 'session'];

export function isContextPage(value: unknown): value is ContextPage {
  if (typeof value !== 'string') return false;
  if (OWN_PAGES.includes(value)) return true;
  return value.startsWith('usage:') && isConsumer(value.slice('usage:'.length));
}

/** The consumer a page is about; null on the panel's own pages. */
export function consumerOf(page: ContextPage): Consumer | null {
  const id = page.startsWith('usage:') ? page.slice('usage:'.length) : null;
  return isConsumer(id) ? id : null;
}

/** The page "‹" goes back to: Usage from a consumer's, the home from the others; none from home. */
export function parentOf(page: ContextPage): ContextPage | null {
  if (page === 'home') return null;
  return consumerOf(page) ? 'usage' : 'home';
}

/** The words of a consumer: its name in Where it goes and on its page. */
export const CONSUMER_NAME: Readonly<Record<Consumer, Parameters<Translate>[0]>> = {
  messages: 'ctx.cat.messages',
  system_tools: 'ctx.cat.systemTools',
  system_prompt: 'ctx.cat.systemPrompt',
  memory_files: 'ctx.cat.instructions',
  skills: 'ctx.cat.skills',
  mcp_tools: 'ctx.cat.mcpTools',
  mcp_instructions: 'ctx.cat.mcpNotes',
  custom_agents: 'ctx.cat.agents',
};

const CONSUMER_ABOUT: Readonly<Record<Consumer, Parameters<Translate>[0]>> = {
  messages: 'ctx.about.messages',
  system_tools: 'ctx.about.systemTools',
  system_prompt: 'ctx.about.systemPrompt',
  memory_files: 'ctx.about.instructions',
  skills: 'ctx.about.skills',
  mcp_tools: 'ctx.about.mcpTools',
  mcp_instructions: 'ctx.about.mcpNotes',
  custom_agents: 'ctx.about.agents',
};

/** A count in words: `1 skill`, `5 skills` (`<key>.one`, `<key>.many`). */
export function counted(
  n: number,
  one: Parameters<Translate>[0],
  many: Parameters<Translate>[0],
  t: Translate,
): string {
  return n === 1 ? t(one) : t(many, { count: n });
}

/** What a consumer takes, as the report counts it; null when it does not name the kind. */
export function categoryTokens(report: ContextReport | null, id: string): number | null {
  const row = report?.categories.find((c) => c.id === id);
  return row ? row.tokens : null;
}

/** A share of the window: `0.6%` under one per cent, else `11%`; null without a window. */
export function windowShare(tokens: number, window: number | null): string | null {
  if (!window || window <= 0) return null;
  const p = (tokens / window) * 100;
  return p > 0 && p < 1 ? `${Math.max(0.1, Math.round(p * 10) / 10)}%` : `${Math.round(p)}%`;
}

export interface PageHead {
  title: string;
  /** The tokens, large at the right of the title; null when the report did not count them. */
  value: string | null;
  /** "1% of the window · 5 skills in the list". */
  share: string | null;
  /** What the tokens are, in one line. */
  about: string;
}

/** The head of a consumer's page; `more` adds to its share line ("5 skills in the list"). */
export function consumerHead(
  consumer: Consumer,
  report: ContextReport | null,
  t: Translate,
  more: string | null = null,
): PageHead {
  const program = t('ctx.program');
  const tokens = categoryTokens(report, consumer);
  const part = tokens === null ? null : windowShare(tokens, report?.maxTokens ?? null);
  const parts = [part === null ? null : t('ctx.page.ofWindow', { share: part }), more].filter(
    (x): x is string => !!x,
  );
  return {
    title: t(CONSUMER_NAME[consumer]),
    value: tokens === null ? null : share(tokens),
    share: parts.length > 0 ? parts.join(' · ') : null,
    about: t(CONSUMER_ABOUT[consumer], { program }),
  };
}

/** A row of a consumer's list: a name, its tokens as a bar and a number. */
export interface TokenLine {
  key: string;
  name: string;
  /** 1 to 100. */
  percent: number;
  value: string;
  tokens: number;
  title?: string;
}

/**
 * Bars of a list against `total` (the consumer's tokens as the report counts them), or against the
 * sum of the rows where that is more: estimates need not add up to the CLI's total.
 */
export function tokenLines(
  rows: readonly { key: string; name: string; tokens: number; title?: string }[],
  total: number | null = null,
): TokenLine[] {
  const sum = rows.reduce((n, r) => n + r.tokens, 0);
  const whole = Math.max(1, total ?? 0, sum);
  return rows.map((r) => ({
    ...r,
    percent: Math.max(1, Math.min(100, Math.round((r.tokens / whole) * 100))),
    value: share(r.tokens),
  }));
}

const byTokens = <T extends { tokens: number }>(rows: T[]): T[] => rows.sort((a, b) => b.tokens - a.tokens);

// ---- Messages ----

/** What the conversation's tokens are made of, most first; the kinds that hold none left out. */
export function messageKinds(b: MessageBreakdown, t: Translate): TokenLine[] {
  const kinds: [string, Parameters<Translate>[0], number][] = [
    ['results', 'ctx.messages.results', b.toolResultTokens],
    ['answers', 'ctx.messages.answers', b.assistantMessageTokens],
    ['calls', 'ctx.messages.calls', b.toolCallTokens],
    ['user', 'ctx.messages.user', b.userMessageTokens],
    ['attachments', 'ctx.messages.attachments', b.attachmentTokens],
    ['redirected', 'ctx.messages.redirected', b.redirectedContextTokens],
    ['unattributed', 'ctx.messages.unattributed', b.unattributedTokens],
  ];
  return tokenLines(
    byTokens(kinds.filter(([, , n]) => n > 0).map(([key, name, tokens]) => ({ key, name: t(name), tokens }))),
  );
}

/** Each tool's calls and results together, most first; the split in its tooltip. */
export function toolUseLines(b: MessageBreakdown, t: Translate): TokenLine[] {
  return tokenLines(
    byTokens(
      b.toolCallsByType
        .map((x) => ({
          key: x.name,
          name: x.name,
          tokens: x.callTokens + x.resultTokens,
          title: t('ctx.messages.toolTitle', { call: share(x.callTokens), result: share(x.resultTokens) }),
        }))
        .filter((x) => x.tokens > 0),
    ),
  );
}

/** The attachments by type, by the CLI's own names, most first. */
export function attachmentLines(b: MessageBreakdown): TokenLine[] {
  return tokenLines(
    byTokens(
      b.attachmentsByType
        .filter((a) => a.tokens > 0)
        .map((a) => ({ key: a.name, name: a.name, tokens: a.tokens })),
    ),
  );
}

/** The sum of the kinds, to say when they do not add up to the Messages row. */
export function kindsTotal(b: MessageBreakdown): number {
  return (
    b.toolCallTokens +
    b.toolResultTokens +
    b.attachmentTokens +
    b.assistantMessageTokens +
    b.userMessageTokens +
    b.redirectedContextTokens +
    b.unattributedTokens
  );
}

// ---- System tools ----

/** The built-in tools a chat's init names (an MCP server's are `mcp__<server>__<tool>`). */
export function builtInTools(tools: readonly string[]): string[] {
  return tools.filter((name) => !name.startsWith('mcp__'));
}

// ---- MCP tools and notes ----

/** A tool's name without its server's prefix (`mcp__issue-tracker__search_issues`: `search_issues`). */
export function toolName(name: string, server: string): string {
  const own = `mcp__${server}__`;
  if (name.startsWith(own)) return name.slice(own.length);
  const m = /^mcp__[^_]+(?:_[^_]+)*?__(.+)$/u.exec(name);
  return m ? (m[1] as string) : name;
}

export interface ServerTools {
  server: string;
  /** What its tools in the context take. */
  tokens: number;
  tools: { name: string; tokens: number }[];
  /** Deferred: in no request until Claude looks one up. */
  deferred: { name: string; tokens: number }[];
}

/** The MCP tools of the report by server, most tokens first; each server's tools likewise. */
export function mcpByServer(report: ContextReport | null): ServerTools[] {
  const out = new Map<string, ServerTools>();
  for (const tool of report?.mcpTools ?? []) {
    const row = out.get(tool.serverName) ?? { server: tool.serverName, tokens: 0, tools: [], deferred: [] };
    const line = { name: toolName(tool.name, tool.serverName), tokens: tool.tokens };
    if (tool.loaded === false) row.deferred.push(line);
    else {
      row.tools.push(line);
      row.tokens += tool.tokens;
    }
    out.set(tool.serverName, row);
  }
  return byTokens(
    [...out.values()].map((s) => ({ ...s, tools: byTokens(s.tools), deferred: byTokens(s.deferred) })),
  );
}

// ---- The home ----

/** The Loaded door's line: "5 servers · 6 skills · 2 files · 3 hooks", the kinds it has. */
export function loadedSummary(
  counts: { servers: number; skills: number; files: number; hooks: number },
  t: Translate,
): string | null {
  const parts = [
    counts.servers > 0 ? counted(counts.servers, 'ctx.home.servers.one', 'ctx.home.servers.many', t) : null,
    counts.skills > 0 ? counted(counts.skills, 'ctx.home.skills.one', 'ctx.home.skills.many', t) : null,
    counts.files > 0 ? counted(counts.files, 'ctx.home.files.one', 'ctx.home.files.many', t) : null,
    counts.hooks > 0 ? counted(counts.hooks, 'ctx.home.hooks.one', 'ctx.home.hooks.many', t) : null,
  ].filter((x): x is string => x !== null);
  return parts.length > 0 ? parts.join(' · ') : null;
}
