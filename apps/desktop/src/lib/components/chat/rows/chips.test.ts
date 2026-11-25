// W3-02c: the sources of steps, as markup (rendered on the server): an MCP step names its server,
// with the server's source as its tooltip; a skill step and an agent step name where they come
// from. Sources come from what the chat received (init, `mcp_status`, a context breakdown); one
// nothing reported is left out.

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
import StepRow from './StepRow.svelte';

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

const noop = () => {};
const row = (tool: ToolItem, s: RowSources | null = sources()) =>
  render(StepRow, {
    props: { step: { kind: 'call', key: tool.key, item: tool }, cwd: null, open: false, onToggle: noop },
    context: context(s),
  }).body;
const block = (item: SubagentItem, s: RowSources | null = sources()) =>
  render(StepRow, {
    props: { step: { kind: 'agent', key: item.key, item }, cwd: null, open: false, onToggle: noop },
    context: context(s),
  }).body;

describe('MCP steps carry their server, with its source (W3-02c)', () => {
  it('a plugin server reads by its own name, its plugin in the tooltip', () => {
    const html = row(call('mcp__plugin_issue-kit_tracker__search', 'mcp', {}, 'plugin:issue-kit:tracker'));
    expect(textOf(html)).toBe('Used search tracker');
    expect(html).toContain('data-tip="Plugin issue-kit"');
  });

  it('a project server and an account connector by their sources', () => {
    const project = row(call('mcp__issue-tracker__comment', 'mcp', {}, 'issue-tracker'));
    expect(textOf(project)).toBe('Used comment issue-tracker');
    expect(project).toContain('data-tip="This project (shared)"');
    const connector = row(call('mcp__claude_ai_Calendar__agenda', 'mcp', {}, 'claude.ai Calendar'));
    expect(textOf(connector)).toBe('Used agenda claude.ai Calendar');
    expect(connector).toContain('data-tip="Account connector"');
  });

  it('a server no report names keeps its name only; outside a chat view too', () => {
    const docs = row(call('mcp__docs__lookup', 'mcp', {}, 'docs'));
    expect(textOf(docs)).toBe('Used lookup docs');
    // Only the row's own tooltip, with the call's full name.
    expect(docs.match(/data-tip="[^"]*"/gu)).toEqual(['data-tip="mcp__docs__lookup"']);
    // No context: the step still names the server (a plugin's by its name).
    expect(textOf(row(call('mcp__tracker__create_issue', 'mcp', {}), null))).toBe(
      'Used create_issue tracker',
    );
  });
});

describe('skill steps name where the skill comes from (W3-02c)', () => {
  it('a plugin’s skill by its name, with or without a chat view', () => {
    const tool = call('Skill', 'skill', { skill: 'issue-kit:triage-plus', args: 'the flaky issues' });
    expect(textOf(row(tool))).toBe('Used triage-plus (issue-kit)');
    expect(textOf(row(tool, null))).toBe('Used triage-plus (issue-kit)');
  });

  it('the account’s skill, and a plain name with the source a breakdown reported', () => {
    expect(textOf(row(call('Skill', 'skill', { skill: 'anthropic-skills:pdf' })))).toBe(
      'Used pdf (your account)',
    );
    expect(textOf(row(call('Skill', 'skill', { skill: 'triage' })))).toBe('Used triage (issue-kit)');
    expect(textOf(row(call('Skill', 'skill', { skill: '/release-notes' })))).toBe(
      'Used release-notes (this project)',
    );
    expect(textOf(row(call('Skill', 'skill', { skill: 'standup' })))).toBe('Used standup (yours)');
    // Unknown, or no breakdown yet: no source is guessed.
    expect(textOf(row(call('Skill', 'skill', { skill: 'review' })))).toBe('Used review');
    expect(textOf(row(call('Skill', 'skill', { skill: 'release-notes' }), sources(null)))).toBe(
      'Used release-notes',
    );
  });
});

describe('agent steps name the agent’s source (W3-02c)', () => {
  it('a plugin’s agent by its name', () => {
    expect(textOf(block(agent('issue-kit:triager'), sources(null)))).toBe(
      'Started Triage the flaky issues Plugin issue-kit',
    );
  });

  it('a breakdown’s custom agent by its source, any other as built-in; nothing without one', () => {
    expect(textOf(block(agent('reviewer')))).toBe('Started Triage the flaky issues This project');
    expect(textOf(block(agent('Explore')))).toBe('Started Triage the flaky issues Built-in');
    expect(textOf(block(agent('Explore'), sources(null)))).toBe('Started Triage the flaky issues');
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
