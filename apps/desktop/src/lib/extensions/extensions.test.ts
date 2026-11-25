// W3-02a: what a chat loaded, in the UI. An open Extensions view asks for the MCP status on
// open and only for the follow-ups the runtime asks for, and nothing else asks (D1, ADR
// 0009); the composer chip counts from what the chat received and sends nothing; the rows,
// their actions and the policy marks (C8); the bridge row; plugin errors; use counts by the
// servers' tool lists; skills by source; the parsers of the new events.

import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatEvent, type ChatEvent, type McpServerView } from '$lib/chat/events';
import { ChatTimeline } from '$lib/chat/timeline.svelte';
import ExtensionsChip from '$lib/components/extensions/ExtensionsChip.svelte';
import ExtensionsTab from '$lib/components/extensions/ExtensionsTab.svelte';
import type { Value } from '$lib/ipc/client';
import type { PolicyView, SessionEvent } from '$lib/runtime/types';
import { policy, sessions } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import {
  marksOf,
  mcpUses,
  namedUses,
  notListed,
  pluginRows,
  problemCount,
  rowActions,
  serverRows,
  skillGroups,
  type ServerRow,
} from './model';
import { McpReads, type Clock } from './reads';
import type { McpRead } from '$lib/runtime';

type Ask = (id: string, opened: boolean) => Promise<McpRead | null>;

let seq = 0;
function ev(kind: string, payload: Record<string, Value> = {}, ts?: number): SessionEvent {
  seq += 1;
  const variants = ['vendorSessionStarted', 'mcpStatusChanged', 'sessionCatalogChanged', 'toolCallStarted'];
  return {
    seq,
    ts: ts ?? seq * 1000,
    sessionId: 's1',
    turnId: null,
    itemId: kind === 'toolCallStarted' ? String(payload.toolUseId) : null,
    kind: variants.includes(kind) ? ({ type: kind } as SessionEvent['kind']) : { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
  };
}
const parse = (e: SessionEvent): ChatEvent => chatEvent(e) as ChatEvent;
/** The item at `i`, which the test's fixture has. */
function at<T>(list: readonly T[], i: number): T {
  const item = list[i];
  if (item === undefined) throw new Error(`no item ${i}`);
  return item;
}

const tool = (name: string, server: string, marks: Record<string, Value> = {}) => ({
  name,
  qualified: `mcp__${server.replace(/[^A-Za-z0-9_-]/g, '_')}__${name}`,
  hasUi: false,
  ...marks,
});

const STATUS: Record<string, Value>[] = [
  {
    name: 'issues',
    status: 'connected',
    source: 'project',
    scope: 'project',
    transport: 'stdio',
    endpoint: { program: 'node.exe', argCount: 3 },
    envNames: ['ISSUES_TOKEN'],
    headerNames: [],
    hasHeadersHelper: false,
    serverInfo: { name: 'issues-server', version: '1.4.0' },
    tools: [tool('search_issues', 'issues', { readOnly: true })],
  },
  {
    name: 'plugin:issue-kit:tracker',
    status: 'connected',
    source: 'plugin',
    scope: 'user',
    transport: 'stdio',
    endpoint: { program: 'npx', argCount: 2 },
    envNames: [],
    headerNames: [],
    hasHeadersHelper: false,
    tools: [tool('search', 'plugin:issue-kit:tracker')],
  },
  {
    name: 'docs',
    status: 'needs-auth',
    source: 'user',
    scope: 'user',
    transport: 'http',
    endpoint: { origin: 'https://docs.example.invalid' },
    envNames: [],
    headerNames: ['X-Api-Key'],
    hasHeadersHelper: false,
    tools: [],
  },
  {
    name: 'broken',
    status: 'failed',
    source: 'local',
    scope: 'local',
    transport: 'stdio',
    error: 'Connection failed: spawn … ENOENT',
    envNames: [],
    headerNames: [],
    hasHeadersHelper: false,
    tools: [],
  },
  {
    name: 'claude.ai Calendar',
    status: 'needs-auth',
    source: 'claudeai',
    scope: 'claudeai',
    transport: 'claudeai-proxy',
    endpoint: { origin: 'https://mcp.example.invalid' },
    envNames: [],
    headerNames: [],
    hasHeadersHelper: false,
    tools: [],
  },
  {
    name: 'org-search',
    status: 'connected',
    source: 'managed',
    scope: 'managed',
    transport: 'http',
    envNames: [],
    headerNames: [],
    hasHeadersHelper: false,
    tools: [],
  },
];

const INIT = (bridge: boolean): Record<string, Value> => ({
  vendorSessionId: 'v1',
  model: 'claude-opus-5-5',
  tools: ['Read'],
  slashCommands: ['clear'],
  mcpServers: [
    { name: 'issues', status: 'pending', source: 'project' },
    { name: 'docs', status: 'needs-auth', source: 'user' },
  ],
  loadedPlugins: [
    {
      name: 'issue-kit',
      own: false,
      path: 'C:\\Users\\<user>\\.claude\\plugins\\cache\\m\\issue-kit\\1.2.0',
    },
    ...(bridge ? [{ name: 'monolith-bridge', own: true }] : []),
  ],
  pluginErrors: [
    { plugin: 'broken-kit', type: 'hooks-invalid', message: 'hooks/hooks.json: Unexpected token' },
  ],
  skills: ['release-notes', 'issue-kit:triage-plus', 'anthropic-skills:pdf'],
  agents: ['Explore', 'issue-kit:triager'],
  terminalSlashCommands: ['login'],
  outputStyle: 'default',
  fastModeState: 'off',
});

/** A chat whose events went through the session and extension stores. */
function chat(events: SessionEvent[], running = true): LiveSession {
  const s = new LiveSession('s1', (run) => run());
  s.running = running;
  s.state = running ? 'idle' : 'exited';
  for (const e of events) {
    const c = parse(e);
    if (c.type === 'init')
      s.init = {
        model: c.model,
        permissionMode: c.permissionMode,
        cwd: c.cwd,
        commands: [],
        tools: c.tools,
        mcpServers: c.mcpServers,
        effort: null,
      };
    sessions.extensions.onEvent(s, c);
    s.timeline.apply([c]);
  }
  return s;
}

afterEach(() => vi.restoreAllMocks());

/** A clock the test advances by hand. */
class FakeClock implements Clock {
  now = 0;
  timers: { at: number; run: () => void; id: number }[] = [];
  #id = 0;
  set(run: () => void, ms: number): unknown {
    const id = ++this.#id;
    this.timers.push({ at: this.now + ms, run, id });
    return id;
  }
  clear(handle: unknown): void {
    this.timers = this.timers.filter((t) => t.id !== handle);
  }
  async advance(ms: number): Promise<void> {
    this.now += ms;
    for (;;) {
      const due = this.timers.filter((t) => t.at <= this.now).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      this.timers = this.timers.filter((t) => t !== due);
      due.run();
      await Promise.resolve();
      await Promise.resolve();
    }
  }
}

const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

describe('MCP status reads of an open Extensions view (D1)', () => {
  it('asks on open, then only the follow-ups the answer asks for, and stops', async () => {
    const clock = new FakeClock();
    const answers = [2_000, 3_000, null];
    const ask = vi.fn<Ask>(async () => ({ asked: true, nextInMs: answers.shift() ?? null }));
    const view = new McpReads(ask, clock);
    expect(view.update('s1', true, true)).toBe(true);
    await flush();
    expect(ask.mock.calls).toEqual([['s1', true]]);
    // The same state again (a re-render): nothing.
    expect(view.update('s1', true, true)).toBe(false);
    await clock.advance(1_999);
    expect(ask).toHaveBeenCalledTimes(1);
    await clock.advance(1);
    await flush();
    expect(ask.mock.calls[1]).toEqual(['s1', false]);
    await clock.advance(3_000);
    await flush();
    expect(ask).toHaveBeenCalledTimes(3);
    // Nothing pending: no more reads, however long the view stays open.
    await clock.advance(60_000);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(clock.timers).toEqual([]);
  });

  it('closing the view stops its follow-ups; a hidden window or a stopped chat never asks', async () => {
    const clock = new FakeClock();
    const ask = vi.fn<Ask>(async () => ({ asked: true, nextInMs: 2_000 }));
    const view = new McpReads(ask, clock);
    expect(view.update('s1', false, true)).toBe(false);
    expect(view.update('s1', true, false)).toBe(false);
    expect(ask).not.toHaveBeenCalled();
    // The process became ready while the view is open: that is its open.
    expect(view.update('s1', true, true)).toBe(true);
    await flush();
    view.update('s1', false, true);
    await clock.advance(30_000);
    expect(ask).toHaveBeenCalledTimes(1);
    // Opened again: one read on open.
    expect(view.update('s1', true, true)).toBe(true);
    // Another chat in the same view: its own open.
    expect(view.update('s2', true, true)).toBe(true);
    await flush();
    view.dispose();
    await clock.advance(30_000);
    expect(ask.mock.calls.map((c) => c[1])).toEqual([true, true, true]);
  });

  it('a click’s answer schedules the open view’s next read', async () => {
    const clock = new FakeClock();
    const ask = vi.fn<Ask>(async () => ({ asked: true, nextInMs: null }));
    const view = new McpReads(ask, clock);
    view.update('s1', true, true);
    await flush();
    view.after({ asked: true, nextInMs: 2_000 });
    await clock.advance(2_000);
    await flush();
    expect(ask.mock.calls).toEqual([
      ['s1', true],
      ['s1', false],
    ]);
    // A closed view ignores a click's answer.
    view.update('s1', false, true);
    view.after({ asked: true, nextInMs: 2_000 });
    await clock.advance(5_000);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('only the Extensions views read, and the composer chip sends nothing', () => {
    const sources = import.meta.glob('../**/*.{svelte,ts}', {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    const production = Object.entries(sources).filter(
      ([f]) => !f.endsWith('.test.ts') && !f.includes('/dev/'),
    );
    const calls = (needle: string) =>
      production
        .filter(([, code]) => code.includes(needle))
        .map(([f]) => f)
        .sort();
    expect(calls('extensions.viewRead(')).toEqual(['../components/extensions/mcpReads.svelte.ts']);
    expect(calls('extensions.view(')).toEqual(['../stores/extensions.svelte.ts']);
    expect(calls('trackMcpReads(')).toEqual([
      '../components/extensions/ExtensionsSummary.svelte',
      '../components/extensions/ExtensionsTab.svelte',
      '../components/extensions/mcpReads.svelte.ts',
    ]);
    const tab = sources['../components/extensions/ExtensionsTab.svelte'] ?? '';
    expect(tab).toMatch(/open = \$derived\(layout\.panelShown === 'context' && /u);
    // The panel mounts it only while it is the view that shows.
    const panel = sources['../components/shell/panels/ContextPanel.svelte'] ?? '';
    expect(panel).toMatch(/\{:else\}\s*<ExtensionsTab /u);
    // The popover's section is a view only while the popover is open.
    const details = sources['../components/chat/SessionDetails.svelte'] ?? '';
    expect(details).toContain('<ExtensionsSummary {session} {open} />');
    const chip = sources['../components/extensions/ExtensionsChip.svelte'] ?? '';
    for (const needle of ['viewRead', 'trackMcpReads', 'toggle(', 'reconnect(', 'signIn(', 'runtime'])
      expect(chip).not.toContain(needle);
    // The MCP actions only from their buttons.
    expect(calls('extensions.toggle(')).toEqual([
      '../components/extensions/ServerRow.svelte',
      '../stores/extensions.svelte.ts',
    ]);
    expect(calls('extensions.signIn(')).toEqual([
      '../components/extensions/ServerRow.svelte',
      '../stores/extensions.svelte.ts',
    ]);
  });
});

describe('the rows and their actions', () => {
  const status = STATUS.map((s) => parse(ev('mcpStatusChanged', { servers: [s] })));
  const views = status.flatMap((e) => (e.type === 'mcpStatus' ? e.servers : []));
  const row = (name: string, init?: { status: string }): ServerRow => {
    const view = views.find((v) => v.name === name) as McpServerView;
    return { name, status: init?.status ?? view.status, source: view.source, view };
  };
  const none = { mcpRestricted: false, extensionsReadOnly: false };

  it('parses mcpStatusChanged rows with names only and the catalog', () => {
    const issues = at(views, 0);
    expect(issues).toMatchObject({
      name: 'issues',
      status: 'connected',
      program: 'node.exe',
      argCount: 3,
      envNames: ['ISSUES_TOKEN'],
      serverInfo: { name: 'issues-server', version: '1.4.0' },
    });
    expect(issues.tools[0]).toMatchObject({ qualified: 'mcp__issues__search_issues', readOnly: true });
    expect(at(views, 2).origin).toBe('https://docs.example.invalid');
    const catalog = parse(
      ev('sessionCatalogChanged', {
        agents: [{ name: 'Explore', model: 'haiku' }, { x: 1 }],
        outputStyle: 'default',
        availableOutputStyles: ['default', 'Learning'],
      }),
    );
    expect(catalog).toMatchObject({
      type: 'catalog',
      catalog: { agents: [{ name: 'Explore', model: 'haiku' }], outputStyles: ['default', 'Learning'] },
    });
  });

  it('offers Sign in for a server that needs it, a link-out for an account connector, Turn on for an off one', () => {
    expect(rowActions(row('docs'), none, true)).toMatchObject({
      signIn: true,
      reconnect: true,
      turnOff: true,
    });
    const connector = rowActions(row('claude.ai Calendar'), none, true);
    expect(connector.signIn).toBe(false);
    expect(connector.connectorSettings).toBe(true);
    expect(rowActions(row('broken'), none, true)).toMatchObject({ signIn: false, reconnect: true });
    expect(rowActions(row('issues', { status: 'disabled' }), none, true)).toMatchObject({
      turnOff: false,
      turnOn: true,
    });
    // Not running: nothing to click but the link-out.
    expect(rowActions(row('docs'), none, false)).toMatchObject({
      signIn: false,
      reconnect: false,
      turnOff: false,
    });
  });

  it('policy marks: managed servers and read-only plugins have no Turn off (C8)', () => {
    const view: PolicyView = {
      profileId: 'p1',
      projectId: null,
      keys: [
        { key: 'managedMcpServers', source: { kind: 'managedFile', location: 'x' }, effect: 'mcpRestricted' },
        {
          key: 'strictPluginOnlyCustomization',
          source: { kind: 'managedFile', location: 'x' },
          effect: 'extensionsReadOnly',
        },
      ],
      notes: [],
      mayApplyUnknown: false,
    };
    const marks = marksOf(view);
    expect(marks).toEqual({ mcpRestricted: true, extensionsReadOnly: true, rulesOnly: false });
    expect(rowActions(row('org-search'), marks, true).turnOff).toBe(false);
    expect(rowActions(row('plugin:issue-kit:tracker'), marks, true).turnOff).toBe(false);
    expect(rowActions(row('issues'), marks, true).turnOff).toBe(true);
    expect(rowActions(row('org-search'), none, true).turnOff).toBe(true);
  });

  it('a newer init’s status wins over an older mcp_status; init-only servers still show', () => {
    const rows = serverRows(
      [
        { name: 'issues', status: 'connected', source: 'project' },
        { name: 'new', status: 'pending', source: null },
      ],
      {
        initAt: 10,
        servers: [{ ...at(views, 0), status: 'pending' }],
        serversAt: 5,
      },
    );
    expect(rows.map((r) => [r.name, r.status, r.view !== null])).toEqual([
      ['issues', 'connected', true],
      ['new', 'pending', false],
    ]);
    const older = serverRows([{ name: 'issues', status: 'pending', source: 'project' }], {
      initAt: 1,
      servers: [at(views, 0)],
      serversAt: 5,
    });
    expect(at(older, 0).status).toBe('connected');
  });

  it('counts uses by the servers’ tool lists (a plugin server’s tool maps to it)', () => {
    const timeline = new ChatTimeline((run) => run());
    timeline.apply([
      parse(
        ev('toolCallStarted', {
          toolUseId: 't1',
          name: 'mcp__plugin_issue-kit_tracker__search',
          kind: 'mcp',
          input: {},
          mcpServer: 'plugin_issue-kit_tracker',
        }),
      ),
      parse(
        ev('toolCallStarted', {
          toolUseId: 't2',
          name: 'mcp__issues__search_issues',
          kind: 'mcp',
          input: {},
        }),
      ),
      parse(
        ev('toolCallStarted', {
          toolUseId: 't3',
          name: 'Skill',
          kind: 'skill',
          input: { skill: 'release-notes' },
        }),
      ),
    ]);
    const rows = views.map((v) => ({ name: v.name, status: v.status, source: v.source, view: v }));
    const uses = mcpUses(timeline.items, rows);
    expect(uses.get('plugin:issue-kit:tracker')).toBe(1);
    expect(uses.get('issues')).toBe(1);
    expect(namedUses(timeline.items).skills.get('release-notes')).toBe(1);
  });
});

describe('plugins, skills and the composer chip', () => {
  it('the bridge row comes last, marked, and only when the chat loaded it; errors show', () => {
    const withBridge = chat([ev('vendorSessionStarted', INIT(true))]);
    const plugins = pluginRows(withBridge.parts.extensions.loaded);
    expect(plugins.map((p) => [p.name, p.own, p.loaded])).toEqual([
      ['issue-kit', false, true],
      ['broken-kit', false, false],
      ['monolith-bridge', true, true],
    ]);
    const html = render(ExtensionsTab, { props: { session: withBridge, cwd: null } }).body;
    expect(html).toContain('Monolith bridge (observe-only)');
    expect(html).toContain('hooks/hooks.json: Unexpected token');
    // The bridge row has no switch: no button inside any plugin row.
    const pluginList = html.slice(
      html.indexOf('data-plugins'),
      html.indexOf('data-extensions-group="skills"'),
    );
    expect(pluginList).not.toContain('<button');
    const without = chat([ev('vendorSessionStarted', INIT(false))]);
    expect(pluginRows(without.parts.extensions.loaded).some((p) => p.own)).toBe(false);
    expect(render(ExtensionsTab, { props: { session: without, cwd: null } }).body).not.toContain(
      'Monolith bridge',
    );
  });

  it('groups skills by source with tokens and "N not listed" once a Usage view read them', () => {
    const report = {
      skills: {
        total: 5,
        included: 3,
        tokens: 600,
        items: [
          { name: 'release-notes', source: 'projectSettings', pluginName: null, tokens: 340 },
          { name: 'issue-kit:triage-plus', source: 'plugin', pluginName: 'issue-kit', tokens: 120 },
        ],
      },
    } as Parameters<typeof skillGroups>[1];
    const groups = skillGroups(['release-notes', 'issue-kit:triage-plus', 'anthropic-skills:pdf'], report);
    expect(groups.map((g) => [g.source, g.skills.map((s) => [s.name, s.tokens])])).toEqual([
      ['project', [['release-notes', 340]]],
      ['plugin', [['issue-kit:triage-plus', 120]]],
      ['account', [['anthropic-skills:pdf', null]]],
    ]);
    expect(notListed(report)).toBe(2);
    expect(notListed(null)).toBeNull();
  });

  it('the chip counts failed and needs-sign-in servers and failed plugins from what arrived, and is absent otherwise', () => {
    const s = chat([
      ev('vendorSessionStarted', INIT(true)),
      ev('mcpStatusChanged', { servers: STATUS, trigger: 'view' }),
    ]);
    const rows = serverRows(s.init?.mcpServers ?? [], s.parts.extensions);
    // docs and the connector need sign-in, broken failed, broken-kit failed to load.
    expect(problemCount(rows, s.parts.extensions.loaded)).toBe(4);
    const html = render(ExtensionsChip, { props: { session: s, compact: false } }).body;
    expect(html).toContain('data-extensions-chip');
    expect(html).toContain('4 extension problems');
    const fine = chat([
      ev('vendorSessionStarted', {
        ...INIT(true),
        pluginErrors: [],
        mcpServers: [{ name: 'issues', status: 'connected' }],
      }),
    ]);
    expect(render(ExtensionsChip, { props: { session: fine, compact: false } }).body).not.toContain(
      'data-extensions-chip',
    );
  });

  it('the tab shows the policy notes and locks a managed server (read-only)', () => {
    const s = chat([
      ev('vendorSessionStarted', INIT(true)),
      ev('mcpStatusChanged', { servers: STATUS, trigger: 'view' }),
    ]);
    vi.spyOn(policy, 'view').mockReturnValue({
      profileId: 'p1',
      projectId: null,
      keys: [
        { key: 'managed-mcp.json', source: { kind: 'managedMcp', location: 'x' }, effect: 'mcpRestricted' },
        {
          key: 'enabledPlugins',
          source: { kind: 'managedFile', location: 'x' },
          effect: 'extensionsReadOnly',
        },
      ],
      notes: [],
      mayApplyUnknown: false,
    });
    const html = render(ExtensionsTab, { props: { session: s, cwd: null } }).body;
    expect(html).toContain('Your organization restricts MCP servers.');
    expect(html).toContain('Your organization manages plugins and skills.');
    const org = html.slice(html.indexOf('data-server="org-search"'));
    expect(org).toContain('Managed by your organization');
    expect(org.slice(0, org.indexOf('</li>'))).not.toContain('data-server-action="turnOff"');
    // Values never reach the view: only names and origins.
    expect(html).toContain('needs-auth');
    expect(html).not.toContain('fake-');
  });
});
