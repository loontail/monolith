// The Context panel's home (review 4-1 item 1, variant A): the report's kinds in three plain parts,
// the bar of the window, and everything that takes room as one list by size.

import { describe, expect, it } from 'vitest';
import { contextReportOf, type ContextReport } from '$lib/chat/events';
import { i18n } from '$lib/i18n/index.svelte';
import type { Value } from '$lib/ipc/client';
import type { ServerItem } from './model';
import { groupOf, sizeRows, spaceBar, spaceOf, tickAt } from './space';

const t = i18n.t;

/** The dev mocks' report: 41.6k of 200k, compacts at 167k. */
const KINDS: [string, string, number][] = [
  ['system_prompt', 'System prompt', 3_100],
  ['system_tools', 'System tools', 11_800],
  ['mcp_tools', 'MCP tools', 1_240],
  ['memory_files', 'Memory files', 2_310],
  ['skills', 'Skills', 860],
  ['custom_agents', 'Custom agents', 420],
  ['messages', 'Messages', 21_900],
];

function report(over: Record<string, Value> = {}): ContextReport {
  const r = contextReportOf({
    totalTokens: 41_630,
    maxTokens: 200_000,
    autoCompactThreshold: 167_000,
    autoCompactEnabled: true,
    categories: [
      ...KINDS.map(([id, name, tokens]) => ({ id, name, tokens, kind: 'used' })),
      { id: 'mcp_tools_deferred', name: 'MCP tools (deferred)', tokens: 2_900, kind: 'deferred' },
      { id: 'autocompact_buffer', name: 'Autocompact buffer', tokens: 33_000, kind: 'buffer' },
      { id: 'free_space', name: 'Free space', tokens: 125_370, kind: 'free' },
    ],
    memoryFiles: [
      { path: 'C:\\src\\atlas\\CLAUDE.md', type: 'Project', tokens: 1_480 },
      { path: 'C:\\src\\atlas\\apps\\desktop\\CLAUDE.md', type: 'Project', tokens: 610 },
      { path: 'C:\\Users\\<user>\\.claude\\CLAUDE.md', type: 'User', tokens: 220 },
    ],
    mcpTools: [
      { name: 'mcp__issue-tracker__search_issues', serverName: 'issue-tracker', tokens: 520, loaded: true },
      { name: 'mcp__issue-tracker__create_issue', serverName: 'issue-tracker', tokens: 410, loaded: true },
      { name: 'mcp__issue-tracker__comment', serverName: 'issue-tracker', tokens: 310, loaded: false },
    ],
    mcpInstructions: [{ serverName: 'issue-tracker', tokens: 90 }],
    agents: [
      {
        agentType: 'reviewer',
        source: 'projectSettings',
        tokens: 260,
        path: 'C:\\src\\atlas\\.claude\\agents\\reviewer.md',
      },
      { agentType: 'kit:explorer', source: 'plugin', pluginId: 'kit@market', tokens: 160 },
    ],
    skills: {
      included: 4,
      tokens: 860,
      items: [
        { name: 'release-notes', source: 'projectSettings', tokens: 340 },
        { name: 'triage', source: 'plugin', tokens: 260 },
        { name: 'pr-summary', source: 'userSettings', tokens: 160 },
        { name: 'changelog', source: 'plugin', tokens: 100 },
      ],
    },
    ...over,
  });
  if (!r) throw new Error('no report');
  return r;
}

const NO_TURN = { contextTokens: null, contextWindow: null, contextAt: null };
const must = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) throw new Error('missing');
  return value;
};

describe('the three parts', () => {
  it('Conversation is Messages; Built in the CLI’s own and what this panel does not know; Added by you the rest', () => {
    expect(groupOf('messages')).toBe('conversation');
    for (const id of ['system_tools', 'system_prompt', 'something_new', null])
      expect(groupOf(id)).toBe('builtIn');
    for (const id of ['memory_files', 'skills', 'mcp_tools', 'mcp_instructions', 'custom_agents'])
      expect(groupOf(id)).toBe('added');
  });

  it('sums the report’s used kinds; free space, the buffer and deferred tools are not in them', () => {
    const space = must(spaceOf(NO_TURN, { report: report(), at: 5 }));
    expect(space).toEqual({
      used: 41_630,
      window: 200_000,
      compactAt: 167_000,
      left: 125_370,
      low: false,
      parts: { conversation: 21_900, builtIn: 14_900, added: 4_830 },
    });
  });

  it('a turn after the report changed the conversation only', () => {
    const turn = { contextTokens: 60_000, contextWindow: 200_000, contextAt: 10 };
    expect(spaceOf(turn, { report: report(), at: 5 })?.parts).toEqual({
      conversation: 40_270,
      builtIn: 14_900,
      added: 4_830,
    });
    // An older turn: the report stands.
    expect(spaceOf({ ...turn, contextAt: 1 }, { report: report(), at: 5 })?.used).toBe(41_630);
  });

  it('what is known before a report, without auto-compaction, and nothing before either', () => {
    const turn = { contextTokens: 160_000, contextWindow: 200_000, contextAt: 3 };
    expect(spaceOf(turn, null)).toEqual({
      used: 160_000,
      window: 200_000,
      compactAt: null,
      left: 40_000,
      low: true,
      parts: null,
    });
    const off = must(spaceOf(NO_TURN, { report: report({ autoCompactEnabled: false }), at: 5 }));
    expect([off.compactAt, off.left]).toEqual([null, 158_370]);
    expect(spaceOf({ contextTokens: 1_200, contextWindow: null, contextAt: 1 }, null)).toMatchObject({
      window: null,
      left: null,
    });
    expect(spaceOf(NO_TURN, null)).toBeNull();
  });
});

describe('the bar', () => {
  it('the parts share what is used, in their proportions; the tick where it compacts', () => {
    const bar = must(spaceBar(must(spaceOf(NO_TURN, { report: report(), at: 5 }))));
    expect(bar.parts.map((p) => [p.group, Math.round(p.percent * 100) / 100])).toEqual([
      ['conversation', 10.95],
      ['builtIn', 7.45],
      ['added', 2.42],
    ]);
    expect(bar.mark).toBe(83.5);
  });

  it('the tick stands on a whole pixel, all of it on the track', () => {
    expect(tickAt(83.5, 363, 2)).toBe(303);
    expect(tickAt(83.3, 363, 2)).toBe(302);
    expect([tickAt(0, 363, 2), tickAt(100, 363, 2), tickAt(99.9, 363, 2)]).toEqual([0, 361, 361]);
  });

  it('one part before a report; none without a window', () => {
    const space = must(spaceOf({ contextTokens: 50_000, contextWindow: 200_000, contextAt: 1 }, null));
    expect(spaceBar(space)).toEqual({ parts: [{ group: 'used', percent: 25 }], mark: null });
    expect(spaceBar({ ...space, window: null })).toBeNull();
  });
});

describe('the list by size', () => {
  const server = {
    key: 'server:issue-tracker',
    server: 'issue-tracker',
    name: 'issue-tracker',
    source: 'project',
  };

  it('one list, the largest first: what each thing is, where it comes from, and what a press does', () => {
    const rows = sizeRows({ report: report(), conversation: 21_900, servers: [server as ServerItem] }, t);
    expect(rows.map((r) => [r.group, r.name, r.note, r.value])).toEqual([
      ['conversation', 'Conversation', 'Messages, answers, tool results', '21.9k'],
      ['builtIn', 'Built-in tools', 'The CLI’s own, the same in every chat', '11.8k'],
      ['builtIn', 'Built-in instructions', 'The CLI’s system prompt', '3.1k'],
      ['added', 'CLAUDE.md', 'Instruction file · project', '1.5k'],
      ['added', 'issue-tracker', 'Server · project · 2 tools', '1k'],
      ['added', '4 skills', 'release-notes, triage, pr-summary, changelog', '0.9k'],
      ['added', 'CLAUDE.md', 'Instruction file · project', '0.6k'],
      ['added', 'reviewer', 'Agent · project', '0.3k'],
      ['added', 'CLAUDE.md', 'Instruction file · account', '0.2k'],
      ['added', 'explorer', 'Agent · plugin kit', '0.2k'],
    ]);
    const by = (key: string) => rows.find((r) => r.key === key);
    expect(by('messages')?.action).toBeNull();
    expect(by('skills')?.action).toEqual({ kind: 'reveal', item: 'group:skills' });
    expect(by('server:issue-tracker')?.action).toEqual({ kind: 'reveal', item: 'server:issue-tracker' });
    expect(by('file:C:\\src\\atlas\\CLAUDE.md')).toMatchObject({
      action: { kind: 'file', path: 'C:\\src\\atlas\\CLAUDE.md' },
      title: 'C:\\src\\atlas\\CLAUDE.md',
    });
    expect(by('agent:reviewer')?.action?.kind).toBe('file');
    expect(by('agent:kit:explorer')?.action).toBeNull();
    // A server the chat does not list: its name, no press.
    expect(
      sizeRows({ report: report(), conversation: 21_900, servers: [] }, t).find(
        (r) => r.key === 'server:issue-tracker',
      ),
    ).toMatchObject({ name: 'issue-tracker', note: 'Server · 2 tools', action: null });
  });

  it('a kind the report counts without listing what it holds is one row; one the panel does not know, the CLI’s name', () => {
    const bare = report({
      categories: [
        { id: 'messages', name: 'Messages', tokens: 900, kind: 'used' },
        { id: 'memory_files', name: 'Memory files', tokens: 2_000, kind: 'used' },
        { id: 'mcp_tools', name: 'MCP tools', tokens: 1_200, kind: 'used' },
        { id: 'mcp_instructions', name: 'MCP instructions', tokens: 300, kind: 'used' },
        { id: 'custom_agents', name: 'Custom agents', tokens: 400, kind: 'used' },
        { id: 'skills', name: 'Skills', tokens: 0, kind: 'used' },
        { id: 'new_kind', name: 'Something new', tokens: 50, kind: 'used' },
      ],
      memoryFiles: [],
      mcpTools: [],
      mcpInstructions: [],
      agents: [],
      skills: { items: [] },
    });
    expect(
      sizeRows({ report: bare, conversation: 900, servers: [] }, t).map((r) => [r.name, r.note, r.value]),
    ).toEqual([
      ['Instruction files', 'Read for this chat', '2k'],
      ['Server tools', 'Tools of your servers', '1.2k'],
      ['Conversation', 'Messages, answers, tool results', '0.9k'],
      ['Agents', 'Their names and descriptions', '0.4k'],
      ['Server notes', 'What your servers tell the model', '0.3k'],
      ['Something new', 'Counted by the CLI', '0.1k'],
    ]);
  });
});
