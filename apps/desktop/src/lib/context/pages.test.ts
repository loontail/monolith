// The pages of the Context panel (32a, 32b, review 4-1 item 1): which page leads back to which, the
// head of the Skills page, bars of a list of tokens, MCP tools by server, and Loaded's summary.

import { describe, expect, it } from 'vitest';
import { contextReportOf, type ContextReport } from '$lib/chat/events';
import { i18n } from '$lib/i18n/index.svelte';
import {
  isContextPage,
  loadedSummary,
  mcpByServer,
  parentOf,
  skillsHead,
  tokenLines,
  toolName,
  windowShare,
} from './pages';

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
  it('home opens Everything by size, Loaded, Log and Session; Skills is under Everything by size', () => {
    for (const page of ['home', 'usage', 'loaded', 'log', 'session', 'usage:skills'])
      expect(isContextPage(page), page).toBe(true);
    for (const junk of ['tabs', 'usage:', 'usage:messages', 'usage:free_space', 'loaded:mcp', 7, null])
      expect(isContextPage(junk), String(junk)).toBe(false);
    expect([parentOf('home'), parentOf('usage'), parentOf('log'), parentOf('usage:skills')]).toEqual([
      null,
      'home',
      'home',
      'usage',
    ]);
  });
});

describe('the head of the Skills page', () => {
  it('its tokens, its share of the window (tenths below one per cent) and how many are listed', () => {
    expect([windowShare(3_526, 1_000_000), windowShare(110_000, 1_000_000), windowShare(1, null)]).toEqual([
      '0.4%',
      '11%',
      null,
    ]);
    expect(windowShare(10, 1_000_000)).toBe('0.1%');
    expect(skillsHead(report({ skills: { included: 29, items: [] } }), t)).toEqual({
      value: '5.8k',
      share: '0.6% of the window · 29 skills in the list',
    });
    // Before a report: nothing to say.
    expect(skillsHead(null, t)).toEqual({ value: null, share: null });
  });

  it('bars stand against the kind’s tokens, or the rows’ sum where that is more', () => {
    const rows = [
      { key: 'a', name: 'a', tokens: 600 },
      { key: 'b', name: 'b', tokens: 300 },
    ];
    expect(tokenLines(rows, 2_100).map((l) => l.percent)).toEqual([29, 14]);
    expect(tokenLines(rows, 100).map((l) => l.percent)).toEqual([67, 33]);
    expect(tokenLines([{ key: 'z', name: 'z', tokens: 0 }]).map((l) => l.percent)).toEqual([1]);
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
