// The pages of the Context panel (32a, 32b): which page leads back to which, the head of a
// consumer's page, and what each consumer's page lists from the CLI's context report (the
// Messages breakdown as 2.1.331's b1 reported it; MCP tools by server; the built-in tools' names).

import { describe, expect, it } from 'vitest';
import { contextReportOf, type ContextReport, type MessageBreakdown } from '$lib/chat/events';
import { i18n } from '$lib/i18n/index.svelte';
import {
  attachmentLines,
  builtInTools,
  consumerHead,
  consumerOf,
  isContextPage,
  kindsTotal,
  loadedSummary,
  mcpByServer,
  messageKinds,
  parentOf,
  tokenLines,
  toolName,
  toolUseLines,
  windowShare,
} from './pages';

const t = i18n.t;

/** b1-main's `messageBreakdown`, as the adapter keeps it (usage_events.rs). */
const B1: MessageBreakdown = {
  toolCallTokens: 49,
  toolResultTokens: 29,
  attachmentTokens: 33_518,
  assistantMessageTokens: 354,
  userMessageTokens: 27,
  redirectedContextTokens: 0,
  unattributedTokens: 0,
  toolCallsByType: [{ name: 'Read', callTokens: 49, resultTokens: 29 }],
  attachmentsByType: [
    { name: 'prompt_snapshot', tokens: 25_442 },
    { name: 'skill_listing', tokens: 4_743 },
    { name: 'deferred_tools_delta', tokens: 1_384 },
    { name: 'date', tokens: 9 },
  ],
};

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
  it('home opens Usage, Loaded, Log and Session; a consumer’s page is under Usage', () => {
    for (const page of ['home', 'usage', 'loaded', 'log', 'session', 'usage:skills', 'usage:memory_files'])
      expect(isContextPage(page), page).toBe(true);
    for (const junk of ['tabs', 'usage:', 'usage:free_space', 'loaded:mcp', 7, null])
      expect(isContextPage(junk), String(junk)).toBe(false);
    expect([parentOf('home'), parentOf('usage'), parentOf('log'), parentOf('usage:messages')]).toEqual([
      null,
      'home',
      'home',
      'usage',
    ]);
    expect([consumerOf('usage:mcp_tools'), consumerOf('usage'), consumerOf('loaded')]).toEqual([
      'mcp_tools',
      null,
      null,
    ]);
  });
});

describe('the head of a consumer’s page', () => {
  it('its tokens, its share of the window (tenths below one per cent) and what they are', () => {
    expect([windowShare(3_526, 1_000_000), windowShare(110_000, 1_000_000), windowShare(1, null)]).toEqual([
      '0.4%',
      '11%',
      null,
    ]);
    expect(windowShare(10, 1_000_000)).toBe('0.1%');
    const head = consumerHead('skills', report(), t, '29 skills in the list');
    expect(head).toEqual({
      title: 'Skills',
      value: '5.8k',
      share: '0.6% of the window · 29 skills in the list',
      about: expect.stringContaining('A skill’s full text comes into Messages when it is used'),
    });
    // The system prompt's text is not the CLI's to give: the page counts it, no more.
    expect(consumerHead('system_prompt', report(), t).about).toBe(
      'The instructions Claude Code gives the model before anything else.',
    );
    // A kind the report does not name: no tokens, no share.
    expect(consumerHead('custom_agents', report(), t)).toMatchObject({ value: null, share: null });
  });
});

describe('Messages (32b)', () => {
  it('lists b1’s kinds most first, its one tool and its attachments by the CLI’s names', () => {
    expect(messageKinds(B1, t).map((l) => [l.name, l.value])).toEqual([
      ['Attachments', '33.5k'],
      ['Answers', '0.4k'],
      ['Tool calls', '0.1k'],
      ['Tool results', '0.1k'],
      ['Your messages', '0.1k'],
    ]);
    // The estimates add up to more than the Messages row (11.2k): the bars stand against their sum.
    expect(kindsTotal(B1)).toBe(33_977);
    expect(messageKinds(B1, t)[0]?.percent).toBe(99);
    expect(toolUseLines(B1, t)).toEqual([
      {
        key: 'Read',
        name: 'Read',
        tokens: 78,
        percent: 100,
        value: '0.1k',
        title: 'calls 0.1k, results 0.1k',
      },
    ]);
    expect(attachmentLines(B1).map((l) => [l.name, l.value, l.percent])).toEqual([
      ['prompt_snapshot', '25.4k', 81],
      ['skill_listing', '4.7k', 15],
      ['deferred_tools_delta', '1.4k', 4],
      ['date', '0.1k', 1],
    ]);
  });

  it('bars stand against the consumer’s tokens, or the rows’ sum where that is more', () => {
    const rows = [
      { key: 'a', name: 'a', tokens: 600 },
      { key: 'b', name: 'b', tokens: 300 },
    ];
    expect(tokenLines(rows, 2_100).map((l) => l.percent)).toEqual([29, 14]);
    expect(tokenLines(rows, 100).map((l) => l.percent)).toEqual([67, 33]);
    expect(tokenLines([{ key: 'z', name: 'z', tokens: 0 }]).map((l) => l.percent)).toEqual([1]);
  });
});

describe('System tools and MCP tools (32b)', () => {
  it('the built-in tools are the init’s names without a server’s', () => {
    expect(builtInTools(['Bash', 'mcp__issue-tracker__search_issues', 'Read', 'Agent'])).toEqual([
      'Bash',
      'Read',
      'Agent',
    ]);
  });

  it('MCP tools by server, loaded and deferred apart, most tokens first', () => {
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

describe('the home', () => {
  it('the Loaded row counts what the chat loaded, the kinds it has', () => {
    expect(loadedSummary({ servers: 5, skills: 6, files: 2, hooks: 3 }, t)).toBe(
      '5 servers · 6 skills · 2 files · 3 hooks',
    );
    expect(loadedSummary({ servers: 1, skills: 0, files: 1, hooks: 0 }, t)).toBe('1 server · 1 file');
    expect(loadedSummary({ servers: 0, skills: 0, files: 0, hooks: 0 }, t)).toBeNull();
  });
});
