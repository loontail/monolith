// The pages of the Context panel and what they show of the CLI's context report: which page leads
// back to which, the head of the Skills page (its tokens, its share of the window), bars of a list
// of tokens, the MCP servers' tools by server, and the Loaded page's summary. Pure; the words come
// from the caller's `t`.

import type { ContextReport } from '$lib/chat/events';
import { share, type Translate } from './format';

/**
 * The panel's pages: its home, Everything by size (`usage`) with the Skills page under it, Loaded,
 * Log and Session.
 */
export type ContextPage = 'home' | 'usage' | 'usage:skills' | 'loaded' | 'log' | 'session';

const PAGES: readonly string[] = ['home', 'usage', 'usage:skills', 'loaded', 'log', 'session'];

export function isContextPage(value: unknown): value is ContextPage {
  return typeof value === 'string' && PAGES.includes(value);
}

/** The page "‹" goes back to: Everything by size from Skills, the home from the others; none from home. */
export function parentOf(page: ContextPage): ContextPage | null {
  if (page === 'home') return null;
  return page === 'usage:skills' ? 'usage' : 'home';
}

/** A count in words: `1 skill`, `5 skills` (`<key>.one`, `<key>.many`). */
export function counted(
  n: number,
  one: Parameters<Translate>[0],
  many: Parameters<Translate>[0],
  t: Translate,
): string {
  return n === 1 ? t(one) : t(many, { count: n });
}

/** What a kind takes, as the report counts it; null when it does not name the kind. */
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
  /** The tokens, large at the right of the title; null when the report did not count them. */
  value: string | null;
  /** "1% of the window · 5 skills in the list". */
  share: string | null;
}

/** The head of the Skills page: what the skills' entries take, their share of the window, how many. */
export function skillsHead(report: ContextReport | null, t: Translate): PageHead {
  const tokens = categoryTokens(report, 'skills');
  const part = tokens === null ? null : windowShare(tokens, report?.maxTokens ?? null);
  const listed = report ? (report.skills.included ?? report.skills.items.length) : null;
  const parts = [
    part === null ? null : t('ctx.page.ofWindow', { share: part }),
    listed === null ? null : counted(listed, 'ctx.skills.count.one', 'ctx.skills.count.many', t),
  ].filter((x): x is string => !!x);
  return {
    value: tokens === null ? null : share(tokens),
    share: parts.length > 0 ? parts.join(' · ') : null,
  };
}

/** A row of a list of tokens: a name, its tokens as a bar and a number. */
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
 * Bars of a list against `total` (the kind's tokens as the report counts them), or against the sum
 * of the rows where that is more: estimates need not add up to the CLI's total.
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

// ---- MCP tools ----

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

// ---- Loaded ----

/** Loaded's summary under its title: "5 servers · 6 skills · 2 files · 3 hooks", the kinds it has. */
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
