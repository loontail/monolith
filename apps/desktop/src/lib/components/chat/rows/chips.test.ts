// W3-02c: the timeline's source chips, as markup (rendered on the server): an MCP row names
// its server and the server's source, a skill row reads "Used skill <name> (<plugin>)", a
// subagent block names the agent's source. Sources come from what the chat received (init,
// `mcp_status`, a context breakdown); one nothing reported is left out.

import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { chatEvent, contextReportOf, type ChatEvent, type ContextReport } from '$lib/chat/events';
import { ChatTimeline, type SubagentItem, type ToolItem } from '$lib/chat/timeline.svelte';
import { agentChip, pluginServer, serverChip, skillChip } from '$lib/extensions/chips';
import type { ServerRow } from '$lib/extensions/model';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { emptyInit } from '$lib/stores/sessionParts';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { ROW_SOURCES, sessionSources, type RowSources } from './sources';
import SubagentBlock from './SubagentBlock.svelte';
import ToolRow from './ToolRow.svelte';

let seq = 0;
const ev = (kind: string, payload: Record<string, Value>): SessionEvent => ({
  seq: ++seq,
  ts: seq * 1000,
  sessionId: 's1',
  turnId: null,
  itemId: null,
  kind: { type: 'other', value: kind } as SessionEvent['kind'],
  payload,
  source: 'stream',
  raw: null,
});
const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);
const textOf = (html: string): string =>
  html
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

/** The text as the eye reads it: tags dropped without adding spaces. */
const flat = (html: string): string => html.replace(/<!--[\s\S]*?-->/gu, '').replace(/<[^>]+>/gu, '');

const SERVERS: ServerRow[] = [
  { name: 'issue-tracker', status: 'connected', source: 'project', view: null },
  { name: 'plugin:issue-kit:tracker', status: 'connected', source: 'plugin', view: null },
  { name: 'claude.ai Calendar', status: 'connected', source: 'claudeai', view: null },
];

const REPORT = contextReportOf({
  totalTokens: 1000,
  agents: [{ agentType: 'reviewer', source: 'projectSettings', tokens: 120 }],
  skills: {
    total: 3,
    included: 3,
    items: [
      { name: 'release-notes', source: 'projectSettings', tokens: 340 },
      { name: 'triage', source: 'plugin', pluginName: 'issue-kit', tokens: 260 },
      { name: 'standup', source: 'userSettings', tokens: 80 },
    ],
  },
}) as ContextReport;

const sources = (report: ContextReport | null = REPORT): RowSources => ({
  servers: () => SERVERS,
  report: () => report,
});
const context = (s: RowSources | null) => (s ? new Map([[ROW_SOURCES, s]]) : undefined);

function call(name: string, kind: string, input: Record<string, Value>, mcpServer?: string): ToolItem {
  const t = new ChatTimeline((run) => run());
  const id = `t${++seq}`;
  t.apply(
    events(
      ev('toolCallStarted', { toolUseId: id, name, kind, input, ...(mcpServer ? { mcpServer } : {}) }),
      // At once: no duration on the row.
      { ...ev('toolCallFinished', { toolUseId: id, result: { text: 'ok' } }), ts: seq * 1000 - 1000 },
    ),
  );
  return t.get(id) as ToolItem;
}

function agent(agentType: string): SubagentItem {
  const t = new ChatTimeline((run) => run());
  const id = `a${++seq}`;
  t.apply(
    events(
      ev('toolCallStarted', {
        toolUseId: id,
        name: 'Agent',
        kind: 'task',
        input: { subagent_type: agentType, description: 'Triage the flaky issues' },
      }),
      ev('subagentStarted', { toolUseId: id, agentType, description: 'Triage the flaky issues' }),
      ev('toolCallFinished', { toolUseId: id, result: { text: 'Done.' } }),
      ev('subagentStopped', { toolUseId: id, agentType, description: '' }),
    ),
  );
  return t.get(id) as SubagentItem;
}

const row = (tool: ToolItem, s: RowSources | null = sources()) =>
  render(ToolRow, { props: { tool, cwd: null }, context: context(s) }).body;
const block = (item: SubagentItem, s: RowSources | null = sources()) =>
  render(SubagentBlock, { props: { item, cwd: null }, context: context(s) }).body;

describe('MCP rows carry their server and its source (W3-02c)', () => {
  it('a plugin server reads by its own name, with its plugin', () => {
    const html = row(call('mcp__plugin_issue-kit_tracker__search', 'mcp', {}, 'plugin:issue-kit:tracker'));
    expect(textOf(html)).toBe('Called search tracker · Plugin issue-kit');
    expect(html).toContain('data-mcp-chip="plugin:issue-kit:tracker"');
    expect(flat(html)).toContain('tracker · Plugin issue-kit');
    expect(html).toContain('title="MCP server plugin:issue-kit:tracker, from Plugin issue-kit"');
  });

  it('a project server and an account connector by their sources', () => {
    expect(textOf(row(call('mcp__issue-tracker__comment', 'mcp', {}, 'issue-tracker')))).toBe(
      'Called comment issue-tracker · This project (shared)',
    );
    expect(textOf(row(call('mcp__claude_ai_Calendar__agenda', 'mcp', {}, 'claude.ai Calendar')))).toBe(
      'Called agenda claude.ai Calendar · Account connector',
    );
  });

  it('a server no report names keeps its name only; outside a chat view too', () => {
    expect(textOf(row(call('mcp__docs__lookup', 'mcp', {}, 'docs')))).toBe('Called lookup docs');
    // No context: the chip still names the server (a plugin's by its name), never "on".
    expect(textOf(row(call('mcp__tracker__create_issue', 'mcp', {}), null))).toBe(
      'Called create_issue tracker',
    );
    expect(
      textOf(row(call('mcp__plugin_issue-kit_tracker__link', 'mcp', {}, 'plugin:issue-kit:tracker'), null)),
    ).toBe('Called link tracker · Plugin issue-kit');
  });
});

describe('skill rows read "Used skill <name> (<plugin>)" (W3-02c)', () => {
  it('a plugin’s skill by its name, with or without a chat view', () => {
    const tool = call('Skill', 'skill', { skill: 'issue-kit:triage-plus', args: 'the flaky issues' });
    expect(textOf(row(tool))).toBe('Used skill triage-plus (issue-kit) · the flaky issues');
    expect(textOf(row(tool, null))).toBe('Used skill triage-plus (issue-kit) · the flaky issues');
  });

  it('the account’s skill, and a plain name with the source a breakdown reported', () => {
    expect(textOf(row(call('Skill', 'skill', { skill: 'anthropic-skills:pdf' })))).toBe(
      'Used skill pdf (your account)',
    );
    expect(textOf(row(call('Skill', 'skill', { skill: 'triage' })))).toBe('Used skill triage (issue-kit)');
    expect(textOf(row(call('Skill', 'skill', { skill: '/release-notes' })))).toBe(
      'Used skill release-notes (this project)',
    );
    expect(textOf(row(call('Skill', 'skill', { skill: 'standup' })))).toBe('Used skill standup (yours)');
    // Unknown, or no breakdown yet: no source is guessed.
    expect(textOf(row(call('Skill', 'skill', { skill: 'review' })))).toBe('Used skill review');
    expect(textOf(row(call('Skill', 'skill', { skill: 'release-notes' }), sources(null)))).toBe(
      'Used skill release-notes',
    );
  });
});

describe('subagent blocks name the agent’s source (W3-02c)', () => {
  it('a plugin’s agent by its name', () => {
    const html = block(agent('issue-kit:triager'), sources(null));
    expect(textOf(html)).toContain('Agent · triager Plugin issue-kit · Triage the flaky issues');
    expect(html).toContain('data-agent-chip');
  });

  it('a breakdown’s custom agent by its source, any other as built-in; nothing without one', () => {
    expect(textOf(block(agent('reviewer')))).toContain('Agent · reviewer This project ·');
    expect(textOf(block(agent('Explore')))).toContain('Agent · Explore Built-in ·');
    const unknown = block(agent('Explore'), sources(null));
    expect(unknown).not.toContain('data-agent-chip');
    expect(textOf(unknown)).toContain('Agent · Explore · Triage the flaky issues');
  });
});

describe('the chip helpers and the chat view’s sources', () => {
  it('splits plugin servers, skills and agents; maps sources to neutral words', () => {
    expect(pluginServer('plugin:issue-kit:tracker')).toEqual({ plugin: 'issue-kit', server: 'tracker' });
    expect(pluginServer('issue-tracker')).toBeNull();
    expect(serverChip('org-search', [{ name: 'org-search', source: 'managed' }]).source).toEqual({
      key: 'extensions.source.organization',
    });
    expect(serverChip('x', []).source).toBeNull();
    expect(skillChip('issue-kit:triage').from).toEqual({
      key: 'extensions.chip.skill.plugin',
      name: 'issue-kit',
    });
    expect(agentChip('ship:deployer').from).toEqual({ key: 'extensions.chip.plugin', name: 'ship' });
    expect(agentChip('', REPORT).from).toBeNull();
  });

  it('reads the chat’s servers from init and `mcp_status`, and its breakdown', () => {
    const session = new LiveSession('s1', (run) => run());
    session.init = {
      ...emptyInit(),
      mcpServers: [{ name: 'issue-tracker', status: 'pending', source: 'project' }],
    };
    const s = sessionSources(() => session);
    expect(s.servers().map((r) => [r.name, r.source])).toEqual([['issue-tracker', 'project']]);
    expect(s.report()).toBeNull();
    expect(sessionSources(() => undefined).servers()).toEqual([]);
  });
});
