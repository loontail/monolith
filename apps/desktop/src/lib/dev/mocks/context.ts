// DEV ONLY. What a chat loaded and what the Context panel asks for: m1's init
// lists (plugins, one with a load error, skills, agents), the `initialize` catalog, MCP servers in
// several states, the settings files' hooks, hook runs; with `ref`, the chat "Clamp terminal
// resize" as the approved pictures show it. An open panel's reads answer with `mcpStatusChanged`;
// pending servers connect at its follow-ups; Turn off here, Turn on, Reconnect, Reload and the
// sign-in answer as the runtime would. Nothing here is real data; paths use placeholders.

import type { ExtensionChoices } from '$lib/chat/events';
import type { ContextFiles } from '$lib/ipc/bindings';
import type { SessionEvent } from '$lib/runtime/types';
import type { Value } from '$lib/ipc/client';
import type { ExtensionChange, McpRead, SignInHandle } from '$lib/runtime/ports';
import { BufferedTerminal } from '$lib/runtime/terminal';
import { COMMANDS_96 } from './commands';
import { ATLAS as ATLAS_ID, CHAT } from './reference';
import { fail, later, ok, wait, type MockArea } from './registry';
import { Script } from './script';
import type { MockSession, MockWorld } from './world';
import { rootOf } from './workspace';

const CONFIG = 'C:\\Users\\<user>\\AppData\\Local\\Monolith\\profiles\\mockwork\\claude';
const ATLAS = 'C:\\src\\atlas';

type Row = Record<string, Value>;

const tool = (name: string, server: string, marks: Row = {}): Row => ({
  name,
  qualified: `mcp__${server.replace(/[^A-Za-z0-9_-]/g, '_')}__${name}`,
  hasUi: false,
  ...marks,
});

const isRef = (world: MockWorld, id: string): boolean => world.flags.has('ref') && id === CHAT.done;

// ---- The demo world: m1 ----

/** The servers of m1, as `mcp_status` reports them once everything settled. */
function demoServers(st: McpState, world: MockWorld): Row[] {
  const rows: Row[] = [
    {
      name: 'issue-tracker',
      status: 'connected',
      source: 'project',
      scope: 'project',
      transport: 'stdio',
      endpoint: { program: 'node', script: 'server.js', argCount: 3 },
      envNames: ['TRACKER_TOKEN', 'TRACKER_URL'],
      headerNames: [],
      serverInfo: { name: 'issue-tracker-server', version: '1.4.0' },
      connectedAt: st.since,
      startedInMs: 2_000,
      tools: [
        tool('search_issues', 'issue-tracker', { readOnly: true }),
        tool('create_issue', 'issue-tracker', { destructive: false, openWorld: true }),
        tool('comment', 'issue-tracker'),
      ],
    },
    {
      name: 'plugin:issue-kit:tracker',
      status: 'connected',
      source: 'plugin',
      scope: 'user',
      transport: 'stdio',
      endpoint: { program: 'npx', args: ['-y', 'tracker-mcp@2.0.1'], argCount: 2 },
      envNames: [],
      headerNames: [],
      connectedAt: st.since,
      startedInMs: null,
      tools: [
        tool('search', 'plugin:issue-kit:tracker', { readOnly: true }),
        tool('link', 'plugin:issue-kit:tracker'),
      ],
    },
    {
      name: 'docs',
      status: st.signedIn.has('docs') ? 'connected' : 'needs-auth',
      source: 'user',
      scope: 'user',
      transport: 'http',
      endpoint: { origin: 'https://docs.example.invalid' },
      envNames: [],
      headerNames: ['X-Api-Key'],
      connectedAt: st.signedIn.has('docs') ? Date.now() : null,
      tools: st.signedIn.has('docs') ? [tool('lookup', 'docs', { readOnly: true })] : [],
    },
    {
      name: 'broken',
      status: st.restarted.has('broken') ? 'connected' : 'failed',
      source: 'local',
      scope: 'local',
      transport: 'stdio',
      endpoint: { program: 'server.exe', args: ['--port', '4110'], argCount: 2 },
      envNames: ['BROKEN_KEY'],
      headerNames: [],
      error: 'MCP error -32000: Connection closed: port 4110 is already in use',
      failure: { exitCode: 1, reason: 'port 4110 is already in use' },
      connectedAt: st.restarted.has('broken') ? Date.now() : null,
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
      tools: [],
    },
    {
      name: 'archive',
      status: st.enabled.has('archive') ? 'connected' : 'disabled',
      source: 'project',
      scope: 'project',
      transport: 'stdio',
      endpoint: { program: 'uvx', script: 'archive-mcp', argCount: 0 },
      envNames: [],
      headerNames: [],
      tools: [],
    },
  ];
  if (world.flags.has('ext-policy'))
    rows.push({
      name: 'org-search',
      status: 'connected',
      source: 'managed',
      scope: 'managed',
      transport: 'http',
      endpoint: { origin: 'https://search.example.invalid' },
      envNames: [],
      headerNames: ['Authorization'],
      tools: [tool('search', 'org-search', { readOnly: true })],
    });
  return rows;
}

/** The init payload's extension fields for m1. */
function demoLoaded(world: MockWorld): Row {
  return {
    loadedPlugins: [
      {
        name: 'issue-kit',
        id: 'issue-kit@market',
        marketplace: 'market',
        path: `${CONFIG}\\plugins\\cache\\market\\issue-kit\\1.2.0`,
      },
      {
        name: 'ship',
        id: 'ship@market',
        marketplace: 'market',
        path: `${CONFIG}\\plugins\\cache\\market\\ship\\0.9.0`,
      },
      { name: 'monolith-bridge', own: true },
    ],
    pluginErrors: world.flags.has('ext-noerrors')
      ? []
      : [
          {
            plugin: 'broken-kit@market',
            type: 'hooks-invalid',
            message: 'hooks/hooks.json: Unexpected token } in JSON at position 41',
            path: `${CONFIG}\\plugins\\cache\\market\\broken-kit\\0.3.0\\hooks\\hooks.json`,
          },
        ],
    skills: ['release-notes', 'triage', 'issue-kit:triage-plus', 'pr-summary', 'anthropic-skills:pdf'],
    agents: ['general-purpose', 'Explore', 'Plan', 'issue-kit:triager', 'reviewer'],
    terminalSlashCommands: ['config', 'login', 'theme', 'vim'],
    outputStyle: 'default',
    fastModeState: 'off',
  };
}

/** What the settings files of m1 say. */
function demoFiles(world: MockWorld): ContextFiles {
  const project = { kind: 'project' as const, projectId: null, label: '' };
  return {
    hooks: [
      {
        id: 'h-check',
        event: 'PreToolUse',
        matcher: 'Write|Edit',
        label: 'check-path.ps1',
        kind: 'command',
        argCount: 0,
        scope: project,
        file: '.claude\\settings.json',
      },
      {
        id: 'h-format',
        event: 'PostToolUse',
        matcher: 'Write|Edit',
        label: 'format.ps1',
        kind: 'command',
        argCount: 1,
        scope: project,
        file: '.claude\\settings.json',
      },
      {
        id: 'h-context',
        event: 'SessionStart',
        matcher: null,
        label: 'context.ps1',
        kind: 'command',
        argCount: 0,
        scope: { kind: 'user', projectId: null, label: '' },
        file: 'settings.json',
      },
    ],
    skillsOff: [{ name: 'deploy', scope: project }],
    serversOff: [],
    plugins: [
      { name: 'issue-kit', version: '1.2.0', from: 'market' },
      { name: 'ship', version: '0.9.0', from: 'market' },
    ],
    allHooksOff: null,
    problems: world.flags.has('ctx-problem')
      ? [
          {
            file: `${ATLAS}\\.claude\\settings.local.json`,
            scope: { kind: 'local', projectId: null, label: '' },
            code: 'invalid',
            line: 12,
          },
        ]
      : [],
  };
}

// ---- The reference: "Clamp terminal resize" ----

/** The servers of the reference chat. */
function refServers(st: McpState): Row[] {
  return [
    {
      name: 'issue-tracker',
      status: 'connected',
      source: 'project',
      scope: 'project',
      transport: 'stdio',
      endpoint: { program: 'node', script: 'server.js', argCount: 3 },
      envNames: ['TRACKER_TOKEN', 'TRACKER_URL'],
      headerNames: [],
      connectedAt: st.since,
      startedInMs: 300,
      tools: [
        tool('search_issues', 'issue-tracker', { readOnly: true }),
        tool('create_issue', 'issue-tracker'),
        tool('comment', 'issue-tracker'),
      ],
    },
    {
      name: 'browser',
      status: 'connected',
      source: 'user',
      scope: 'user',
      transport: 'stdio',
      endpoint: { program: 'npx', script: 'browser-mcp', argCount: 1 },
      envNames: [],
      headerNames: [],
      connectedAt: st.since + 2_000,
      startedInMs: 1_800,
      tools: Array.from({ length: 12 }, (_, i) =>
        tool(`page_${i + 1}`, 'browser', { readOnly: i % 2 === 0 }),
      ),
    },
    {
      name: 'database',
      status: st.signedIn.has('database') ? 'connected' : 'needs-auth',
      source: 'user',
      scope: 'user',
      transport: 'http',
      endpoint: { origin: 'https://db.example.invalid' },
      envNames: [],
      headerNames: ['Authorization'],
      connectedAt: st.signedIn.has('database') ? Date.now() : null,
      tools: [],
    },
    {
      name: 'plugin:ui-kit:design-bridge',
      status: st.restarted.has('plugin:ui-kit:design-bridge') ? 'connected' : 'failed',
      source: 'plugin',
      scope: 'user',
      transport: 'stdio',
      endpoint: { program: 'bridge.exe', args: ['--port', '4110'], argCount: 2 },
      envNames: [],
      headerNames: [],
      error: 'MCP error -32000: Connection closed: port 4110 is already in use (exit code 1)',
      failure: { exitCode: 1, reason: 'port 4110 is already in use' },
      tools: [],
    },
  ];
}

const REF_PLUGINS: Row = {
  loadedPlugins: [
    {
      name: 'issue-kit',
      id: 'issue-kit@market',
      marketplace: 'market',
      path: `${CONFIG}\\plugins\\cache\\market\\issue-kit\\1.2.0`,
    },
    {
      name: 'ui-kit',
      id: 'ui-kit@market',
      marketplace: 'market',
      path: `${CONFIG}\\plugins\\cache\\market\\ui-kit\\0.4.0`,
    },
    { name: 'monolith-bridge', own: true },
  ],
  pluginErrors: [
    {
      plugin: 'ui-kit@market',
      type: 'mcp-server-failed',
      message: 'design-bridge did not start',
      path: `${CONFIG}\\plugins\\cache\\market\\ui-kit\\0.4.0\\.mcp.json`,
    },
  ],
  skills: ['release-notes', 'issue-kit:triage-plus', 'pdf', 'code-review'],
  agents: ['general-purpose', 'Explore', 'reviewer'],
  terminalSlashCommands: [],
  outputStyle: 'default',
  fastModeState: 'off',
};

function refFiles(): ContextFiles {
  const project = { kind: 'project' as const, projectId: null, label: '' };
  return {
    hooks: [
      {
        id: 'h-check',
        event: 'PreToolUse',
        matcher: 'Write|Edit',
        label: 'check-path.ps1',
        kind: 'command',
        argCount: 0,
        scope: project,
        file: '.claude\\settings.json',
      },
      {
        id: 'h-format',
        event: 'PostToolUse',
        matcher: 'Write|Edit',
        label: 'format.ps1',
        kind: 'command',
        argCount: 1,
        scope: project,
        file: '.claude\\settings.json',
      },
      {
        id: 'h-context',
        event: 'SessionStart',
        matcher: null,
        label: 'context.ps1',
        kind: 'command',
        argCount: 0,
        scope: project,
        file: '.claude\\settings.json',
      },
    ],
    skillsOff: [{ name: 'deploy', scope: project }],
    serversOff: [],
    plugins: [
      { name: 'issue-kit', version: '1.2.0', from: 'market' },
      { name: 'ui-kit', version: '0.4.0', from: 'market' },
    ],
    allHooksOff: null,
    problems: [],
  };
}

/**
 * What the conversation's `messages` tokens are made of, in the shape the adapter keeps of
 * `messageBreakdown` (2.1.331's b1): the CLI's own estimates, the attachments by the CLI's own
 * names. As in the recording they need not add up to the Messages row: the attachments alone come
 * near it.
 */
export function messageBreakdown(messages: number): Record<string, Value> {
  const part = (share: number) => Math.round(messages * share);
  const calls = part(0.08);
  const results = part(0.65);
  // Each tool's share of the calls and of the results.
  const tools: [string, number, number][] = [
    ['Read', 0.34, 0.68],
    ['Bash', 0.3, 0.19],
    ['Grep', 0.12, 0.09],
    ['mcp__issue-tracker__search_issues', 0.06, 0.03],
    ['Edit', 0.18, 0.01],
  ];
  const attachments: [string, number][] = [
    ['prompt_snapshot', part(0.24)],
    ['skill_listing', 2_100],
    ['agent_listing_delta', 960],
    ['deferred_tools_delta', 610],
    ['mcp_instructions_delta', 520],
    ['environment', 150],
    ['session_context', 91],
    ['date', 9],
  ];
  return {
    toolCallTokens: calls,
    toolResultTokens: results,
    attachmentTokens: attachments.reduce((n, [, tokens]) => n + tokens, 0),
    assistantMessageTokens: part(0.19),
    userMessageTokens: part(0.04),
    redirectedContextTokens: 0,
    unattributedTokens: 0,
    toolCallsByType: tools
      .map(([name, call, result]) => ({
        name,
        callTokens: Math.round(calls * call),
        resultTokens: Math.round(results * result),
      }))
      .sort((a, b) => b.callTokens + b.resultTokens - (a.callTokens + a.resultTokens)),
    attachmentsByType: attachments
      .map(([name, tokens]) => ({ name, tokens }))
      .sort((a, b) => b.tokens - a.tokens),
  };
}

/** What `get_context_usage {detail:"summary"}` reports for the reference chat: 42k of 200k. */
export function refBreakdown(): Record<string, Value> {
  const used: [string, string, number][] = [
    ['messages', 'Messages', 22_100],
    ['system_tools', 'System tools', 12_000],
    ['system_prompt', 'System prompt', 3_100],
    ['memory_files', 'Memory files', 2_300],
    ['skills', 'Skills', 2_100],
    ['mcp_tools', 'MCP tools', 1_200],
    ['custom_agents', 'Custom agents', 400],
  ];
  // What the CLI counts in all (its own rounding of the kinds below).
  const total = 42_000;
  return {
    model: 'claude-opus-5-5',
    totalTokens: total,
    maxTokens: 200_000,
    percentage: Math.round((total / 200_000) * 100),
    autoCompactThreshold: 167_000,
    autoCompactEnabled: true,
    categories: [
      ...used.map(([id, name, tokens]) => ({ id, name, tokens, kind: 'used' })),
      { id: 'system_tools_deferred', name: 'System tools (deferred)', tokens: 4_100, kind: 'deferred' },
      { id: 'autocompact_buffer', name: 'Autocompact buffer', tokens: 33_000, kind: 'buffer' },
      { id: 'free_space', name: 'Free space', tokens: 200_000 - total - 33_000, kind: 'free' },
    ],
    memoryFiles: [{ path: `${ATLAS}\\CLAUDE.md`, type: 'Project', tokens: 1_800 }],
    mcpTools: [],
    mcpInstructions: [],
    agents: [{ agentType: 'reviewer', source: 'projectSettings', tokens: 400 }],
    skills: {
      total: 4,
      included: 4,
      tokens: 2_100,
      items: [
        {
          name: 'release-notes',
          source: 'projectSettings',
          path: `${ATLAS}\\.claude\\skills\\release-notes\\SKILL.md`,
          tokens: 120,
        },
        {
          name: 'triage-plus',
          source: 'plugin',
          pluginName: 'issue-kit',
          pluginId: 'issue-kit@market',
          tokens: 90,
        },
        { name: 'pdf', source: 'userSettings', tokens: 140 },
        { name: 'code-review', source: 'userSettings', tokens: 110 },
      ],
    },
    messageBreakdown: messageBreakdown(22_100),
  };
}

/** The reference chat's turn: the skills it loaded, two searches and the hooks around its edits. */
export function refTurn(s: Script): void {
  s.tool('Skill', 'skill', { skill: 'release-notes' }, 'Launching skill: release-notes');
  s.add('hookRun', hook('PreToolUse', 'PreToolUse:Write', 'success', 0, 41), 300);
  for (let i = 0; i < 2; i++)
    s.tool('mcp__issue-tracker__search_issues', 'mcp', { query: 'resize' }, '2 issues', {
      ms: 400,
      mcpServer: 'issue-tracker',
    });
  s.add('hookRun', hook('PostToolUse', 'PostToolUse:Write', 'failed', 1, null), 300);
  s.tool('Skill', 'skill', { skill: 'issue-kit:triage-plus' }, 'Launching skill: triage-plus');
}

let hookN = 0;
const hook = (
  event: string,
  name: string,
  outcome: string,
  exitCode: number,
  durationMs: number | null,
): Row => ({
  hookId: `hook-${++hookN}`,
  event,
  name,
  outcome,
  exitCode,
  durationMs,
});

// ---- The fake CLI's state per chat ----

interface McpState {
  /** When the servers connected. */
  since: number;
  signedIn: Set<string>;
  restarted: Set<string>;
  enabled: Set<string>;
  /** When pending servers connect (`ext-pending`), ms since the epoch. */
  connectAt: number;
  /** When the open view started its follow-ups. */
  opened: number | null;
  choices: ExtensionChoices;
  /** What the running process was launched with. */
  launched: ExtensionChoices;
}

const NONE: ExtensionChoices = { pluginsOff: [], skillsOff: [], serversOff: {} };

const states = new Map<string, McpState>();

function stateOf(world: MockWorld, id: string): McpState {
  let st = states.get(id);
  if (!st) {
    const seeded: ExtensionChoices = world.flags.has('ext-off')
      ? { pluginsOff: [], skillsOff: [], serversOff: { broken: false } }
      : world.flags.has('ext-choices')
        ? { pluginsOff: ['ship@market'], skillsOff: ['triage'], serversOff: { 'issue-tracker': true } }
        : NONE;
    st = {
      since: world.now - 50 * 60_000,
      signedIn: new Set(),
      restarted: new Set(),
      enabled: new Set(),
      connectAt: world.flags.has('ext-pending') ? Date.now() + 2_000 : 0,
      opened: null,
      choices: seeded,
      launched: world.flags.has('ext-choices') ? NONE : seeded,
    };
    states.set(id, st);
  }
  return st;
}

/**
 * The servers a chat's CLI has. With `ref`, as its init said (./reference): atlas's chats have the
 * picture's, the others only the issue tracker.
 */
function serversOf(world: MockWorld, id: string, st: McpState): Row[] {
  if (!world.flags.has('ref')) return demoServers(st, world);
  if (world.chats.find((c) => c.id === id)?.projectId === ATLAS_ID) return refServers(st);
  return demoServers(st, world).filter((r) => r.name === 'issue-tracker');
}

/** What the CLI reports: a server the process was launched without is not started. */
function rowsOf(world: MockWorld, id: string): Row[] {
  const st = stateOf(world, id);
  const rows = serversOf(world, id, st);
  const pending = Date.now() < st.connectAt;
  return rows.map((r) => {
    const name = String(r.name);
    if (Object.hasOwn(st.launched.serversOff, name))
      return { ...r, status: 'disabled', tools: [], connectedAt: null };
    if (pending && ['issue-tracker', 'plugin:issue-kit:tracker'].includes(name))
      return { ...r, status: 'pending', tools: [], connectedAt: null, startedInMs: null };
    return r;
  });
}

/** One answer: the rows as `mcpStatusChanged`, and when the view may ask again. */
function answer(world: MockWorld, s: MockSession, trigger: string): McpRead {
  const rows = rowsOf(world, s.chat.id);
  s.emit('mcpStatusChanged', { servers: rows as unknown as Value, trigger });
  const st = stateOf(world, s.chat.id);
  const pending = rows.some((r) => r.status === 'pending');
  if (!pending || st.opened === null) return { asked: true, nextInMs: null };
  return Date.now() - st.opened < 60_000 ? { asked: true, nextInMs: 5_000 } : { asked: true, nextInMs: null };
}

const enabled = (world: MockWorld): boolean =>
  world.flags.has('ref') ||
  ['ext', 'ext-pending', 'ext-policy', 'ext-signin-fail', 'ext-off', 'ext-choices'].some((f) =>
    world.flags.has(f),
  );

/** The choices after one change (the core's `ExtensionChoices::with`). */
function withChange(c: ExtensionChoices, change: ExtensionChange, project: boolean): ExtensionChoices {
  const toggle = (list: readonly string[], name: string, off: boolean) =>
    off ? [...new Set([...list, name])] : list.filter((n) => n !== name);
  switch (change.kind) {
    case 'plugin':
      return { ...c, pluginsOff: toggle(c.pluginsOff, change.id, change.off) };
    case 'skill':
      return { ...c, skillsOff: toggle(c.skillsOff, change.name, change.off) };
    case 'server': {
      const rest = Object.fromEntries(Object.entries(c.serversOff).filter(([k]) => k !== change.name));
      return { ...c, serversOff: change.off ? { ...rest, [change.name]: project } : rest };
    }
  }
}

// ---- Seeding ----

/** Puts events into a stored history after the first of `kind`, a second apart. */
function insertAfter(s: MockSession, kind: string, events: [string, Row][]): void {
  const at = s.events.findIndex(
    (e) => e.kind.type === kind || (e.kind.type === 'other' && e.kind.value === kind),
  );
  if (at < 0) return;
  const base = s.events[at] as SessionEvent;
  const added = events.map(([k, payload], i): SessionEvent => ({
    ...base,
    ts: base.ts + (i + 1) * 1000,
    itemId: null,
    kind: { type: 'other', value: k },
    payload,
  }));
  s.events.splice(at + 1, 0, ...added);
  s.events.forEach((e, i) => (e.seq = i + 1));
  s.seq = s.events.length;
}

function patch(s: MockSession, kind: string, fields: Row): void {
  const e = s.events.find((x) => x.kind.type === kind);
  if (e && typeof e.payload === 'object' && e.payload && !Array.isArray(e.payload))
    Object.assign(e.payload, fields);
}

export const context: MockArea = {
  flags: {
    ext: 'm1 loaded plugins (one failed), skills, agents and hooks; its MCP servers are connected, need sign-in, failed, are off in the project, or are an account connector',
    'ext-pending': 'with ext: m1’s servers are pending for 2 s after the panel opens (the 5 s follow-up)',
    'ext-policy': 'with ext: an organization server (its buttons are the organization’s)',
    'ext-signin-fail': 'with ext: the MCP sign-in ends with exit code 1',
    'ext-own-setup': 'with ext: the chat runs on the adopted default login (its MCP sign-in asks once more)',
    'ext-off': 'with ext: m1 turned the failed server off',
    'ext-noerrors': 'with ext: no plugin load errors',
    'ext-status': 'with ext: m1’s history already holds an mcp_status answer',
    'ext-choices': 'with ext: m1 turned a server, a skill and a plugin off; they wait for the next message',
    'ctx-problem': 'with ext: a settings file is not valid JSON',
    'ctx-files-fail': 'the settings files cannot be read',
    'ctx-exited': 'with ext: m1’s process ended after being idle (what it loaded stays)',
    'ctx-log-long': 'with ext: m1’s log holds 2,100 lines (older ones are not kept)',
  },
  seed: (world) => {
    if (!enabled(world)) return;
    const m1chat = world.chats.find((c) => c.id === 'm1');
    if (!m1chat) return;
    const m1 = world.session(m1chat);
    const st = stateOf(world, 'm1');
    patch(m1, 'processStarted', {
      cliVersion: '2.1.330',
      resumed: false,
      cwd: 'C:\\src\\monolith',
      addDirs: [],
    });
    patch(m1, 'vendorSessionStarted', {
      ...demoLoaded(world),
      mcpServers: demoServers(st, world).map((r) => ({ name: r.name, status: r.status, source: r.source })),
    });
    const s = new Script('m1-ext');
    s.add(
      'sessionCatalogChanged',
      {
        agents: [
          { name: 'general-purpose', description: 'General-purpose agent' },
          { name: 'Explore', description: 'Explores a codebase', model: 'haiku' },
          { name: 'Plan', description: 'Plans an implementation', model: 'inherit' },
          { name: 'issue-kit:triager', description: 'Triages issues', model: 'sonnet' },
          { name: 'reviewer', description: 'Reviews diffs' },
        ],
        outputStyle: 'default',
        availableOutputStyles: ['default'],
        fastModeState: 'off',
      },
      10,
    );
    s.add('hookRun', hook('SessionStart', 'SessionStart:startup', 'success', 0, 120), 20);
    s.tool('mcp__issue-tracker__search_issues', 'mcp', { query: 'bridge' }, '3 issues', {
      ms: 420,
      mcpServer: 'issue-tracker',
    });
    s.add('hookRun', hook('PreToolUse', 'PreToolUse:Edit', 'success', 0, 41), 20);
    s.add('hookRun', hook('PostToolUse', 'PostToolUse:Edit', 'failed', 1, 230), 20);
    s.add('hookRun', hook('PreToolUse', 'PreToolUse:Bash', 'blocked', 2, 12), 20);
    s.tool('Skill', 'skill', { skill: 'release-notes' }, 'Launching skill: release-notes');
    s.add('commandsChanged', { commands: COMMANDS_96 }, 10);
    if (world.flags.has('ext-status'))
      s.add('mcpStatusChanged', { servers: rowsOf(world, 'm1') as unknown as Value, trigger: 'view' }, 10);
    if (world.flags.has('ext-choices'))
      s.add('extensionChoicesChanged', {
        kind: 'server',
        name: 'issue-tracker',
        off: true,
        pending: true,
        choices: st.choices as unknown as Value,
      });
    if (world.flags.has('ctx-exited')) {
      s.add('processExited', { exitCode: 0, idleExit: true }, 200).status('exited');
      m1.running = false;
    }
    if (world.flags.has('ctx-log-long'))
      for (let i = 0; i < 2_100; i++)
        s.add(
          'hookRun',
          hook(
            'PreToolUse',
            'PreToolUse:Read',
            i % 50 === 7 ? 'failed' : 'success',
            i % 50 === 7 ? 1 : 0,
            30,
          ),
          5,
        );
    m1.record(s);
  },
  reference: (world) => {
    const done = world.sessions.get(CHAT.done);
    if (!done) return;
    const st = stateOf(world, CHAT.done);
    const start = done.events.find((e) => e.kind.type === 'processStarted')?.ts ?? world.now;
    st.since = start + 300;
    patch(done, 'processStarted', { cliVersion: '2.1.330', resumed: false, cwd: ATLAS, addDirs: [] });
    patch(done, 'vendorSessionStarted', {
      ...REF_PLUGINS,
      mcpServers: refServers(st).map((r) => ({ name: r.name, status: r.status, source: r.source })),
    });
    // The launch's reads and its SessionStart hook, right after init.
    insertAfter(done, 'vendorSessionStarted', [
      ['hookRun', hook('SessionStart', 'SessionStart:startup', 'success', 0, 120)],
      ['contextUsageReported', refBreakdown()],
      ['mcpStatusChanged', { servers: refServers(st) as unknown as Value, trigger: 'launch' }],
    ]);
  },
  runtime: (world) => ({
    extensions: {
      // One read on open, focus, a turn's end; follow-ups every 5 s while a server is pending.
      view: async (sessionId, opened) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running || !enabled(world)) return ok({ asked: false, nextInMs: null });
        const st = stateOf(world, sessionId);
        if (opened) st.opened = Date.now();
        else if (st.opened === null) return ok({ asked: false, nextInMs: null });
        await wait(150);
        return ok(answer(world, s, 'view'));
      },
      files: async (sessionId) => {
        await wait(120);
        if (world.flags.has('ctx-files-fail'))
          return fail('slowFiles', 'the settings files took too long to read');
        if (isRef(world, sessionId)) return ok(refFiles());
        return enabled(world)
          ? ok(demoFiles(world))
          : ok({ hooks: [], skillsOff: [], serversOff: [], plugins: [], allHooksOff: null, problems: [] });
      },
      openFile: async (sessionId, path) => {
        await wait(80);
        const s = world.sessions.get(sessionId);
        if (!s) return fail('notFound', 'no such chat');
        const root = rootOf(world, s.chat.projectId);
        if (!root || !path.toLowerCase().startsWith(`${root.path.toLowerCase()}\\`))
          return fail('notFound', `${path} is not there any more`);
        return ok({ root, path: path.slice(root.path.length + 1).replaceAll('\\', '/') });
      },
      enable: async (sessionId, server, ownSetupConfirmed) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running) return fail('notRunning', 'no process runs');
        if (world.flags.has('ext-own-setup') && !ownSetupConfirmed)
          return fail('ownSetupConfirm', 'this changes your own Claude Code setup; confirm it first');
        await wait(400);
        const st = stateOf(world, sessionId);
        st.enabled.add(server);
        st.opened = Date.now();
        return ok(answer(world, s, 'action'));
      },
      reconnect: async (sessionId, server) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running) return fail('notRunning', 'no process runs');
        await wait(500);
        const st = stateOf(world, sessionId);
        st.restarted.add(server);
        st.opened = Date.now();
        return ok(answer(world, s, 'action'));
      },
      choose: async (sessionId, change) => {
        const s = world.sessions.get(sessionId);
        if (!s) return fail('notFound', 'no such chat');
        await wait(250);
        const st = stateOf(world, sessionId);
        st.choices = withChange(
          st.choices,
          change,
          change.kind === 'server' && change.name === 'issue-tracker',
        );
        // A skill goes to the running process at once; the rest waits for the next message.
        if (change.kind === 'skill') st.launched = withChange(st.launched, change, false);
        const pending = s.running && JSON.stringify(st.choices) !== JSON.stringify(st.launched);
        const name = change.kind === 'plugin' ? change.id : change.name;
        s.emit('extensionChoicesChanged', {
          kind: change.kind,
          name,
          off: change.off,
          pending,
          choices: st.choices as unknown as Value,
        });
        return ok({ choices: st.choices, pending });
      },
      reload: async (sessionId) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running) return fail('notRunning', 'no process runs');
        await wait(400);
        s.emit('pluginsReloaded', { errorCount: 1 });
        return ok(null);
      },
      signIn: async (sessionId, server, ownSetupConfirmed, onEvent) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running) return fail('notRunning', 'no process runs');
        // As in the core: the adopted default login asks once more.
        if (world.flags.has('ext-own-setup') && !ownSetupConfirmed)
          return fail('ownSetupConfirm', 'this changes your own Claude Code setup; confirm it first');
        let live = true;
        later(1_600, () => {
          if (!live) return;
          const code = world.flags.has('ext-signin-fail') ? 1 : 0;
          onEvent({ type: 'exited', exitCode: code });
          if (code !== 0) return;
          stateOf(world, sessionId).signedIn.add(server);
          later(500, () => {
            const read = answer(world, s, 'action');
            const row = rowsOf(world, sessionId).find((r) => r.name === server);
            onEvent({
              type: 'reconnected',
              status: row ? String(row.status) : null,
              nextInMs: read.nextInMs,
            });
          });
        });
        const handle: SignInHandle = { cancel: () => (live = false) };
        return ok(handle);
      },
      signInConsole: async (sessionId, server) => {
        const encode = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
        const terminal = new BufferedTerminal(
          {
            write: (data) => {
              if (data.includes('\r')) {
                terminal.push(encode('\r\n\x1b[32mAuthentication successful (mock).\x1b[0m\r\n'));
                stateOf(world, sessionId).signedIn.add(server);
                terminal.emit({ type: 'exited', exitCode: 0 });
                const s = world.sessions.get(sessionId);
                const read = s ? answer(world, s, 'action') : null;
                terminal.emit({
                  type: 'mcpReconnected',
                  status: 'connected',
                  nextInMs: read?.nextInMs ?? null,
                });
              } else terminal.push(encode(data));
            },
            resize: () => {},
            close: () => {},
          },
          `mcp-${sessionId}`,
        );
        later(300, () =>
          terminal.push(
            encode(
              `Authenticating with ${server}...\r\nOpen this address in your browser:\r\n  https://docs.example.invalid/authorize?client=<mock>\r\nPaste the code here, then press Enter: `,
            ),
          ),
        );
        return ok(terminal);
      },
    },
  }),
};
