// DEV ONLY. What a chat loaded (W3-02a; docs/design/extensions.md): m1's init lists
// (plugins with a load error, skills, agents), the `initialize` catalog, and MCP servers in
// several states; an open Extensions view's reads answer with `mcpStatusChanged`, pending
// servers connect at the view's follow-ups; Turn off / on, Reconnect and the sign-in answer
// as the runtime would. Nothing here is real data; paths use placeholders.

import type { Value } from '$lib/ipc/client';
import type { McpRead, SignInHandle } from '$lib/runtime/ports';
import { BufferedTerminal } from '$lib/runtime/terminal';
import { COMMANDS_96 } from './commands';
import { fail, later, ok, wait, type MockArea } from './registry';
import { Script } from './script';
import type { MockSession, MockWorld } from './world';

const CONFIG = 'C:\\Users\\<user>\\AppData\\Local\\Dardanus\\profiles\\mockwork\\claude';

type Row = Record<string, Value>;

const tool = (name: string, server: string, marks: Row = {}): Row => ({
  name,
  qualified: `mcp__${server.replace(/[^A-Za-z0-9_-]/g, '_')}__${name}`,
  hasUi: false,
  ...marks,
});

/** The servers of m1, as `mcp_status` reports them once everything settled. */
function settled(signedIn: boolean, off: ReadonlySet<string>, policy: boolean): Row[] {
  const rows: Row[] = [
    {
      name: 'issue-tracker',
      status: 'connected',
      source: 'project',
      scope: 'project',
      transport: 'stdio',
      endpoint: { program: 'node.exe', argCount: 3 },
      envNames: ['TRACKER_TOKEN', 'TRACKER_URL'],
      headerNames: [],
      hasHeadersHelper: false,
      serverInfo: { name: 'issue-tracker-server', version: '1.4.0' },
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
      endpoint: { program: 'npx', argCount: 2 },
      envNames: [],
      headerNames: [],
      hasHeadersHelper: false,
      tools: [
        tool('search', 'plugin:issue-kit:tracker', { readOnly: true }),
        { ...tool('link', 'plugin:issue-kit:tracker'), hasUi: true },
      ],
    },
    {
      name: 'docs',
      status: signedIn ? 'connected' : 'needs-auth',
      source: 'user',
      scope: 'user',
      transport: 'http',
      endpoint: { origin: 'https://docs.example.invalid' },
      envNames: [],
      headerNames: ['X-Api-Key'],
      hasHeadersHelper: false,
      tools: signedIn ? [tool('lookup', 'docs', { readOnly: true })] : [],
    },
    {
      name: 'broken',
      status: 'failed',
      source: 'local',
      scope: 'local',
      transport: 'stdio',
      endpoint: { program: 'server.exe', argCount: 0 },
      envNames: ['BROKEN_KEY'],
      headerNames: [],
      hasHeadersHelper: false,
      error: 'Connection failed: spawn … ENOENT (BROKEN_KEY=…)',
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
  ];
  if (policy)
    rows.push({
      name: 'org-search',
      status: 'connected',
      source: 'managed',
      scope: 'managed',
      transport: 'http',
      endpoint: { origin: 'https://search.example.invalid' },
      envNames: [],
      headerNames: ['Authorization'],
      hasHeadersHelper: true,
      tools: [tool('search', 'org-search', { readOnly: true })],
    });
  return rows.map((r) => (off.has(String(r.name)) ? { ...r, status: 'disabled', tools: [] } : r));
}

/** The init payload's extension fields for m1. */
function loaded(world: MockWorld, bridge: boolean): Row {
  const plugins: Row[] = [
    { name: 'issue-kit', own: false, path: `${CONFIG}\\plugins\\cache\\market\\issue-kit\\1.2.0` },
    { name: 'ship', own: false, path: `${CONFIG}\\plugins\\cache\\market\\ship\\0.9.0` },
  ];
  if (bridge) plugins.push({ name: 'dardanus-bridge', own: true });
  return {
    loadedPlugins: plugins,
    pluginErrors: world.flags.has('ext-noerrors')
      ? []
      : [
          {
            plugin: 'broken-kit',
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

/** Per mock chat: the servers' state as the fake CLI keeps it. */
interface McpState {
  off: Set<string>;
  signedIn: boolean;
  /** When the pending servers connect (`ext-pending`), ms since the epoch. */
  connectAt: number;
  /** The open view's follow-up steps left. */
  opened: number | null;
}

const states = new Map<string, McpState>();

function stateOf(world: MockWorld, id: string): McpState {
  let s = states.get(id);
  if (!s) {
    s = {
      off: new Set(world.flags.has('ext-off') ? ['broken'] : []),
      signedIn: false,
      connectAt: world.flags.has('ext-pending') ? Date.now() + 4_000 : 0,
      opened: null,
    };
    states.set(id, s);
  }
  return s;
}

function servers(world: MockWorld, id: string): Row[] {
  const st = stateOf(world, id);
  const rows = settled(st.signedIn, st.off, world.flags.has('ext-policy'));
  if (Date.now() >= st.connectAt) return rows;
  return rows.map((r) =>
    ['issue-tracker', 'plugin:issue-kit:tracker', 'docs'].includes(String(r.name))
      ? { ...r, status: 'pending', tools: [], serverInfo: null }
      : r,
  );
}

/** One answer: the rows, published as `mcpStatusChanged`, and when the view may ask again. */
function answer(world: MockWorld, s: MockSession, trigger: string): McpRead {
  const rows = servers(world, s.chat.id);
  s.emit('mcpStatusChanged', { servers: rows as unknown as Value, trigger });
  const st = stateOf(world, s.chat.id);
  const pending = rows.some((r) => r.status === 'pending');
  if (!pending || st.opened === null) return { asked: true, nextInMs: null };
  const elapsed = Date.now() - st.opened;
  const next = [2_000, 5_000, 15_000].find((ms) => ms > elapsed);
  return { asked: true, nextInMs: next === undefined ? null : next - elapsed };
}

const enabled = (world: MockWorld) =>
  ['ext', 'ext-pending', 'ext-policy', 'ext-signin-fail', 'ext-off'].some((f) => world.flags.has(f));

export const extensions: MockArea = {
  flags: {
    ext: 'm1 loaded plugins (one failed), skills, agents; its MCP servers are connected, need sign-in, failed, or are an account connector',
    'ext-pending':
      'with ext: m1’s servers are pending for 4 s after the view opens (the 2 and 5 s follow-ups)',
    'ext-policy':
      'with ext: an organization server; MCP restricted and plugins read-only by policy (no Turn off on them)',
    'ext-signin-fail': 'with ext: the MCP sign-in ends with exit code 1',
    'ext-off': 'with ext: the failed server was turned off',
    'ext-noerrors': 'with ext: no plugin load errors',
    'ext-status': 'with ext: m1’s history already holds an mcp_status answer',
  },
  seed: (world) => {
    if (!enabled(world)) return;
    const m1chat = world.chats.find((c) => c.id === 'm1');
    if (!m1chat) return;
    const m1 = world.session(m1chat);
    const init = m1.events.find((e) => e.kind.type === 'vendorSessionStarted');
    if (init && typeof init.payload === 'object' && init.payload && !Array.isArray(init.payload)) {
      const p = init.payload as Row;
      Object.assign(p, loaded(world, true));
      p.mcpServers = settled(false, new Set(), world.flags.has('ext-policy')).map((r) => ({
        name: r.name,
        status:
          world.flags.has('ext-pending') && r.source !== 'claudeai' && r.name !== 'broken'
            ? 'pending'
            : r.status,
        source: r.source,
      }));
    }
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
        availableOutputStyles: ['default', 'Explanatory', 'Learning', 'issue-kit:Terse'],
        fastModeState: 'off',
      },
      10,
    );
    // Calls that count as uses.
    s.add(
      'toolCallStarted',
      {
        toolUseId: 'm1-ext-t1',
        name: 'mcp__issue-tracker__search_issues',
        kind: 'mcp',
        input: { query: 'bridge' },
        mcpServer: 'issue-tracker',
      },
      30,
      { itemId: 'm1-ext-t1' },
    );
    s.add('toolCallFinished', { toolUseId: 'm1-ext-t1', result: '3 issues' }, 30, { itemId: 'm1-ext-t1' });
    s.add(
      'toolCallStarted',
      { toolUseId: 'm1-ext-t2', name: 'Skill', kind: 'skill', input: { skill: 'release-notes' } },
      30,
      { itemId: 'm1-ext-t2' },
    );
    s.add('toolCallFinished', { toolUseId: 'm1-ext-t2', result: 'Launching skill: release-notes' }, 30, {
      itemId: 'm1-ext-t2',
    });
    // W3-02c: the 96-command `/` menu, and rows that carry source chips (a plugin server's
    // tool, a plugin's and the account's skills, a plugin's agent).
    s.add('commandsChanged', { commands: COMMANDS_96 }, 10);
    const c = new Script('m1-chips');
    c.tool('mcp__plugin_issue-kit_tracker__search', 'mcp', { query: 'flaky resize test' }, '2 issues', {
      mcpServer: 'plugin:issue-kit:tracker',
    });
    c.tool(
      'Skill',
      'skill',
      { skill: 'issue-kit:triage-plus', args: 'the two flaky issues' },
      'Launching skill',
    );
    c.tool('Skill', 'skill', { skill: 'anthropic-skills:pdf' }, 'Launching skill: pdf');
    c.subagent(
      'issue-kit:triager',
      'Triage the flaky resize issues',
      (parent) => {
        c.tool('mcp__plugin_issue-kit_tracker__link', 'mcp', { issue: '#212' }, 'linked', {
          parent,
          mcpServer: 'plugin:issue-kit:tracker',
        });
      },
      'Both issues are the same flake; #212 is linked to this branch.',
    );
    if (world.flags.has('ext-status'))
      s.add('mcpStatusChanged', { servers: servers(world, 'm1') as unknown as Value, trigger: 'view' }, 10);
    m1.record(s);
    m1.record(c);
  },
  runtime: (world) => ({
    extensions: {
      // D1: one read on open; the follow-ups only while a server is pending (2, 5, 15 s).
      view: async (sessionId, opened) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running || !enabled(world)) return ok({ asked: false, nextInMs: null });
        const st = stateOf(world, sessionId);
        if (opened) {
          st.opened = Date.now();
          if (world.flags.has('ext-pending') && st.connectAt <= Date.now()) st.connectAt = Date.now() + 4_000;
        } else if (st.opened === null) return ok({ asked: false, nextInMs: null });
        await wait(150);
        return ok(answer(world, s, 'view'));
      },
      toggle: async (sessionId, server, on) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running) return fail('notRunning', 'no process runs');
        if (world.flags.has('ext-policy') && ['org-search', 'plugin:issue-kit:tracker'].includes(server))
          return fail('policyLocked', 'your organization’s policy manages this MCP server');
        await wait(300);
        const st = stateOf(world, sessionId);
        if (on) st.off.delete(server);
        else st.off.add(server);
        st.opened = Date.now();
        return ok(answer(world, s, 'action'));
      },
      reconnect: async (sessionId) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running) return fail('notRunning', 'no process runs');
        await wait(500);
        stateOf(world, sessionId).opened = Date.now();
        return ok(answer(world, s, 'action'));
      },
      signIn: async (sessionId, server, onEvent) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running) return fail('notRunning', 'no process runs');
        let live = true;
        later(1_600, () => {
          if (!live) return;
          const code = world.flags.has('ext-signin-fail') ? 1 : 0;
          onEvent({ type: 'exited', exitCode: code });
          if (code !== 0) return;
          stateOf(world, sessionId).signedIn = true;
          later(500, () => {
            answer(world, s, 'action');
            const row = servers(world, sessionId).find((r) => r.name === server);
            onEvent({ type: 'reconnected', status: row ? String(row.status) : null });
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
                stateOf(world, sessionId).signedIn = true;
                terminal.emit({ type: 'exited', exitCode: 0 });
                const s = world.sessions.get(sessionId);
                if (s) answer(world, s, 'action');
                terminal.emit({ type: 'mcpReconnected', status: 'connected' });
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
