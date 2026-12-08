// The sources of steps, as markup (rendered on the server): a server's step names the server, its
// tooltip the server's source; a skill's says where the skill comes from; an agent's names its kind,
// its tooltip where the agent comes from. Sources come from what the chat received (init,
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
import CallStep from './CallStep.svelte';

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
      ev('toolCallFinished', { toolUseId: id, result: { text: 'ok' } }),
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
/** What a step names beside its target: the server or the kind of agent. */
const said = (html: string): string =>
  /data-step-source[^>]*>([\s\S]*?)<\/span>/u
    .exec(html)?.[1]
    ?.replace(/<[^>]+>/gu, '')
    .trim() ?? '';
/** The tooltip of the step's row: where its server or agent comes from, nothing else. */
const tip = (html: string): string => {
  const row = /<button[^>]*data-step-toggle[^>]*>/u.exec(html)?.[0] ?? '';
  return /data-tip="([^"]*)"/u.exec(row)?.[1] ?? '';
};
const from = tip;
const step = (tool: ToolItem, s: RowSources | null = sources()) =>
  render(CallStep, {
    props: {
      step: { kind: 'call', key: tool.key, item: tool },
      first: true,
      last: true,
      cwd: null,
      onToggle: noop,
    },
    context: context(s),
  }).body;
const agentStep = (item: SubagentItem, s: RowSources | null = sources()) =>
  render(CallStep, {
    props: {
      step: { kind: 'agent', key: item.key, item },
      first: true,
      last: true,
      cwd: null,
      onToggle: noop,
    },
    context: context(s),
  }).body;

describe('a server’s step names the server, and its tooltip the server’s source', () => {
  it('a plugin server by its own name, a project server and an account connector by their sources', () => {
    const plugin = step(call('mcp__plugin_issue-kit_tracker__search', 'mcp', {}, 'plugin:issue-kit:tracker'));
    expect(plugin).toContain('data-step="mcp"');
    expect(said(plugin)).toBe('tracker');
    expect(from(plugin)).toBe('Plugin issue-kit');
    const project = step(call('mcp__issue-tracker__comment', 'mcp', {}, 'issue-tracker'));
    expect([said(project), from(project)]).toEqual(['issue-tracker', 'This project (shared)']);
    const account = step(call('mcp__claude_ai_Calendar__agenda', 'mcp', {}, 'claude.ai Calendar'));
    expect([said(account), from(account)]).toEqual(['claude.ai Calendar', 'Account connector']);
  });

  it('a server no report names keeps its name only; outside a chat view too', () => {
    const docs = step(call('mcp__docs__lookup', 'mcp', {}, 'docs'));
    expect([said(docs), tip(docs)]).toEqual(['docs', '']);
    expect(said(step(call('mcp__tracker__create_issue', 'mcp', {}), null))).toBe('tracker');
  });
});

describe('a step’s tooltip never holds the whole of what it acted on', () => {
  it('a command, however long, and a file are read by opening the step', () => {
    const script = `python3 - <<'EOF'\n${'print(1)\n'.repeat(200)}EOF`;
    const command = step(call('Bash', 'bash', { command: script }));
    expect(command).toContain('data-step-toggle');
    expect(command).not.toContain('data-tip');
    expect(command).not.toContain('print(1)\nprint(1)');
    const read = step(call('Read', 'read', { file_path: 'C:\\p\\crates\\runtime\\src\\session.rs' }));
    expect(read).not.toContain('data-tip');
  });
});

describe('a skill’s step says where the skill comes from', () => {
  it('a plugin’s skill, the account’s and one a breakdown reported; none guessed', () => {
    expect(step(call('Skill', 'skill', { skill: 'issue-kit:triage-plus' }))).toContain('(issue-kit)');
    expect(step(call('Skill', 'skill', { skill: 'anthropic-skills:pdf' }))).toContain('(your account)');
    // Nothing in brackets after its name (its markup's classes have some of their own).
    const words = step(call('Skill', 'skill', { skill: 'review' }))
      .replace(/<!--[\s\S]*?-->/gu, '')
      .replace(/<(?:[^>"]|"[^"]*")*>/gu, ' ');
    expect(words).toContain('review');
    expect(words).not.toContain('(');
  });
});

describe('an agent’s step names its kind, and its tooltip where the agent comes from', () => {
  it('a plugin’s agent by its name, a breakdown’s by its source, any other as built-in', () => {
    const plugin = agentStep(agent('issue-kit:triager'), sources(null));
    expect([said(plugin), from(plugin)]).toEqual(['triager', 'Plugin issue-kit']);
    expect(from(agentStep(agent('reviewer')))).toBe('This project');
    const explore = agentStep(agent('Explore'));
    expect([said(explore), from(explore)]).toEqual(['Explore', 'Built-in']);
    expect(agentStep(agent('Explore'), sources(null))).not.toContain('Built-in');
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
