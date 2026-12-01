// The pages of the Context panel and what they show of the CLI's context report: which page leads
// back to which, the MCP servers' tools by server, and the Loaded page's summary. Pure; the words
// come from the caller's `t`.

import type { ContextReport } from '$lib/chat/events';
import type { Translate } from './format';

/** The panel's pages: its home (how full, everything in it by size), Loaded, Log and Session. */
export type ContextPage = 'home' | 'loaded' | 'log' | 'session';

const PAGES: readonly string[] = ['home', 'loaded', 'log', 'session'];

export function isContextPage(value: unknown): value is ContextPage {
  return typeof value === 'string' && PAGES.includes(value);
}

/** The page "‹" goes back to: the home from the others; none from home. */
export function parentOf(page: ContextPage): ContextPage | null {
  return page === 'home' ? null : 'home';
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
