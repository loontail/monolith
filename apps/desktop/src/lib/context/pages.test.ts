// The pages of the Context panel (32a, 32b, review 4-1 item 1): which page leads back to which, MCP
// tools by server, and Loaded's summary.

import { describe, expect, it } from 'vitest';
import { contextReportOf, type ContextReport } from '$lib/chat/events';
import { i18n } from '$lib/i18n/index.svelte';
import { isContextPage, loadedSummary, mcpByServer, parentOf, toolName } from './pages';

const t = i18n.t;

const report = (over: Record<string, unknown> = {}): ContextReport => {
  const r = contextReportOf({
    totalTokens: 32_920,
    maxTokens: 1_000_000,
    categories: [
      { id: 'system_prompt', name: 'System prompt', tokens: 3_526, kind: 'used' },
      { id: 'skills', name: 'Skills', tokens: 5_847, kind: 'used' },
      { id: 'messages', name: 'Messages', tokens: 11_249, kind: 'used' },
      { id: 'mcp_tools', name: 'MCP tools', tokens: 1_240, kind: 'used' },
    ],
    ...over,
  });
  if (!r) throw new Error('no report');
  return r;
};

describe('the pages and their way back', () => {
  it('the home opens Loaded, Log and Session, and each goes back to it', () => {
    for (const page of ['home', 'loaded', 'log', 'session']) expect(isContextPage(page), page).toBe(true);
    // The list by size is the home's own: no page of it, nor of the skills under it.
    for (const junk of ['usage', 'usage:skills', 'tabs', 'loaded:mcp', 7, null])
      expect(isContextPage(junk), String(junk)).toBe(false);
    expect([parentOf('home'), parentOf('loaded'), parentOf('log'), parentOf('session')]).toEqual([
      null,
      'home',
      'home',
      'home',
    ]);
  });
});

describe('MCP tools (32b)', () => {
  it('by server, loaded and deferred apart, most tokens first', () => {
    const r = report({
      mcpTools: [
        { name: 'mcp__issue-tracker__search_issues', serverName: 'issue-tracker', tokens: 520, loaded: true },
        { name: 'mcp__issue-tracker__comment', serverName: 'issue-tracker', tokens: 310, loaded: false },
        { name: 'mcp__issue-tracker__create_issue', serverName: 'issue-tracker', tokens: 410, loaded: true },
        { name: 'mcp__docs__find', serverName: 'docs', tokens: 900 },
      ],
    });
    expect(mcpByServer(r)).toEqual([
      {
        server: 'issue-tracker',
        tokens: 930,
        tools: [
          { name: 'search_issues', tokens: 520 },
          { name: 'create_issue', tokens: 410 },
        ],
        deferred: [{ name: 'comment', tokens: 310 }],
      },
      { server: 'docs', tokens: 900, tools: [{ name: 'find', tokens: 900 }], deferred: [] },
    ]);
    // A recording's names are scrubbed apart from their server's: the tool's own part stays.
    expect(toolName('mcp__connector_15__tool_16', 'connector_17')).toBe('tool_16');
    expect(toolName('plain', 'x')).toBe('plain');
  });
});

describe('Loaded', () => {
  it('its summary counts what the chat loaded, the kinds it has', () => {
    expect(loadedSummary({ servers: 5, skills: 6, files: 2, hooks: 3 }, t)).toBe(
      '5 servers · 6 skills · 2 files · 3 hooks',
    );
    expect(loadedSummary({ servers: 1, skills: 0, files: 1, hooks: 0 }, t)).toBe('1 server · 1 file');
    expect(loadedSummary({ servers: 0, skills: 0, files: 0, hooks: 0 }, t)).toBeNull();
  });
});
