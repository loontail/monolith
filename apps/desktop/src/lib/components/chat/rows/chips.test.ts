// The sources of windows, as markup (rendered on the server): a server's window is named after the
// server and says the server's source; a skill's says where the skill comes from; an agent's where
// the agent comes from. Sources come from what the chat received (init, `mcp_status`, a context
// breakdown); one nothing reported is left out.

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
import ToolWindow from './ToolWindow.svelte';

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
const said = (html: string): string =>
  /data-window-source[^>]*>([\s\S]*?)<\/span>/u
    .exec(html)?.[1]
    ?.replace(/<[^>]+>/gu, '')
    .trim() ?? '';
const win = (tool: ToolItem, s: RowSources | null = sources()) =>
  render(ToolWindow, {
    props: { step: { kind: 'call', key: tool.key, item: tool }, cwd: null, open: false, onToggle: noop },
    context: context(s),
  }).body;
const agentWin = (item: SubagentItem, s: RowSources | null = sources()) =>
  render(ToolWindow, {
    props: { step: { kind: 'agent', key: item.key, item }, cwd: null, open: false, onToggle: noop },
    context: context(s),
  }).body;

describe('a server’s window is named after it, and says its source', () => {
  it('a plugin server by its own name, a project server and an account connector by their sources', () => {
    const plugin = win(call('mcp__plugin_issue-kit_tracker__search', 'mcp', {}, 'plugin:issue-kit:tracker'));
    expect(plugin).toContain('data-tool-window="mcp"');
    expect(said(plugin)).toBe('Plugin issue-kit');
    expect(said(win(call('mcp__issue-tracker__comment', 'mcp', {}, 'issue-tracker')))).toBe(
      'This project (shared)',
    );
    expect(said(win(call('mcp__claude_ai_Calendar__agenda', 'mcp', {}, 'claude.ai Calendar')))).toBe(
      'Account connector',
    );
  });

  it('a server no report names keeps its name only; outside a chat view too', () => {
    expect(win(call('mcp__docs__lookup', 'mcp', {}, 'docs'))).not.toContain('data-window-source');
    expect(win(call('mcp__tracker__create_issue', 'mcp', {}), null)).not.toContain('data-window-source');
  });
});

describe('a skill’s window says where the skill comes from', () => {
  it('a plugin’s skill, the account’s and one a breakdown reported; none guessed', () => {
    expect(win(call('Skill', 'skill', { skill: 'issue-kit:triage-plus' }))).toContain('(issue-kit)');
    expect(win(call('Skill', 'skill', { skill: 'anthropic-skills:pdf' }))).toContain('(your account)');
    expect(win(call('Skill', 'skill', { skill: 'review' }))).not.toContain('(');
  });
});

describe('an agent’s window says where the agent comes from', () => {
  it('a plugin’s agent by its name, a breakdown’s by its source, any other as built-in', () => {
    expect(said(agentWin(agent('issue-kit:triager'), sources(null)))).toBe('Plugin issue-kit');
    expect(said(agentWin(agent('reviewer')))).toBe('This project');
    expect(said(agentWin(agent('Explore')))).toBe('Built-in');
    expect(agentWin(agent('Explore'), sources(null))).not.toContain('data-window-source');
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
