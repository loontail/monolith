// The pages of the Context panel and what they show of the CLI's context report: the pages in the
// order of the menu that picks them, and the MCP servers' tools by server. Pure; the words come from
// the caller's `t`.

import type { ContextReport } from '$lib/chat/events';
import type { Translate } from './format';

/**
 * The panel's pages: its home, Overview (how full, everything in it by size, what needs the user),
 * then Loaded, Log and Session. Esc on any of the others goes to the home.
 */
export type ContextPage = 'home' | 'loaded' | 'log' | 'session';

/** In the order of the page menu in the panel's header. */
export const CONTEXT_PAGES: readonly ContextPage[] = ['home', 'loaded', 'log', 'session'];

export function isContextPage(value: unknown): value is ContextPage {
  return typeof value === 'string' && (CONTEXT_PAGES as readonly string[]).includes(value);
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
