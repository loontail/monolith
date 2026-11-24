// DEV ONLY. What a chat loaded (W3-02a; docs/design/extensions.md): m1's init lists
// (plugins with a load error, skills, agents), the `initialize` catalog, and MCP servers in
// several states; an open Extensions view's reads answer with `mcpStatusChanged`, pending
// servers connect at the view's follow-ups; Turn off / on, Reconnect and the sign-in answer
// as the runtime would. Nothing here is real data; paths use placeholders.
//
// W3-02b: per-chat choices (`choose`, the servers' switch), the installed plugins, Reload,
// the held reload (`ext-held`) and the restart, answered as the runtime would, with the
// `extensionChoicesChanged` event; `ext-choices` seeds m1 with choices that wait for the
// next start.

import type { ExtensionChoices } from '$lib/chat/events';
import type { Value } from '$lib/ipc/client';
import type {
  ChoiceAnswer,
  ExtensionChange,
  InstalledPlugin,
  McpRead,
  SignInHandle,
} from '$lib/runtime/ports';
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
  /** W3-02b: the chat's choices, and what its process runs with. */
  choices: ExtensionChoices;
  running: ExtensionChoices;
}

const NO_CHOICES: ExtensionChoices = {
  plugins: {},
  skills: {},
  serversOff: {},
  connectorsOff: false,
  agentsOff: [],
  outputStyle: null,
};

/** `ext-choices`: m1 turned a plugin, a skill, an agent and the style off or on. */
const SEEDED: ExtensionChoices = {
  plugins: { 'ship@market': false },
  skills: { triage: 'name-only' },
  serversOff: {},
  connectorsOff: false,
  agentsOff: ['reviewer'],
  outputStyle: 'Explanatory',
};

/** What m1's account has installed (`plugin list --json`, reduced). */
const INSTALLED: InstalledPlugin[] = [
  { id: 'issue-kit@market', name: 'issue-kit', scope: 'user', version: '1.2.0', enabled: true, errors: 0 },
  { id: 'ship@market', name: 'ship', scope: 'user', version: '0.9.0', enabled: true, errors: 0 },
  { id: 'lint-kit@market', name: 'lint-kit', scope: 'user', version: '2.0.1', enabled: false, errors: 0 },
  {
    id: 'broken-kit@market',
    name: 'broken-kit',
    scope: 'project',
    version: '0.3.0',
    enabled: true,
    errors: 1,
  },
];

const same = (a: ExtensionChoices, b: ExtensionChoices): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The choices after one change (the runtime's `ExtensionChoices::with`). */
function withChange(c: ExtensionChoices, change: ExtensionChange, project: boolean): ExtensionChoices {
  const next: ExtensionChoices = {
    plugins: { ...c.plugins },
    skills: { ...c.skills },
    serversOff: { ...c.serversOff },
    connectorsOff: c.connectorsOff,
    agentsOff: [...c.agentsOff],
    outputStyle: c.outputStyle,
  };
  const without = <T>(r: Readonly<Record<string, T>>, key: string): Record<string, T> =>
    Object.fromEntries(Object.entries(r).filter(([k]) => k !== key));
  switch (change.kind) {
    case 'plugin':
      next.plugins =
        change.on === null ? without(next.plugins, change.id) : { ...next.plugins, [change.id]: change.on };
      break;
    case 'skill':
      next.skills =
        change.state === null
          ? without(next.skills, change.name)
          : { ...next.skills, [change.name]: change.state };
      break;
    case 'server':
      next.serversOff = change.off
        ? { ...next.serversOff, [change.name]: project }
        : without(next.serversOff, change.name);
      break;
    case 'connectors':
      next.connectorsOff = change.off;
      break;
    case 'agent':
      next.agentsOff = change.off
        ? [...new Set([...next.agentsOff, change.name])]
        : next.agentsOff.filter((n) => n !== change.name);
      break;
    case 'outputStyle':
      next.outputStyle = change.style;
      break;
  }
  return next;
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
      choices: world.flags.has('ext-choices') ? SEEDED : NO_CHOICES,
      running: NO_CHOICES,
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
  ['ext', 'ext-pending', 'ext-policy', 'ext-signin-fail', 'ext-off', 'ext-choices', 'ext-held'].some((f) =>
    world.flags.has(f),
  );

/** A choice's answer, with the event the runtime publishes. */
function chosen(
  world: MockWorld,
  s: MockSession,
  change: ExtensionChange,
  applied: ChoiceAnswer['applied'],
  mcp: McpRead | null,
): ChoiceAnswer {
  const st = stateOf(world, s.chat.id);
  const live = applied === 'now';
  if (live && (change.kind === 'plugin' || change.kind === 'skill' || change.kind === 'server'))
    st.running = withChange(st.running, change, false);
  const pending = s.running && !same(st.choices, st.running);
  const name =
    change.kind === 'plugin'
      ? change.id
      : change.kind === 'outputStyle'
        ? change.style
        : 'name' in change
          ? change.name
          : null;
  s.emit('extensionChoicesChanged', {
    kind: change.kind,
    name,
    applied,
    pending,
    choices: st.choices as unknown as Value,
  });
  // Only issue-kit brings an MCP server: its reload names it.
  const server =
    change.kind === 'plugin' && change.id.startsWith('issue-kit@') ? ['plugin:issue-kit:tracker'] : [];
  const held = applied === 'held' ? { serversAdded: [], serversRemoved: server, lspToolChange: null } : null;
  return { applied, choices: st.choices, pending, cacheImpact: held, skipped: [], mcp };
}

export const extensions: MockArea = {
  flags: {
    ext: 'm1 loaded plugins (one failed), skills, agents; its MCP servers are connected, need sign-in, failed, or are an account connector',
    'ext-pending':
      'with ext: m1’s servers are pending for 4 s after the view opens (the 2 and 5 s follow-ups)',
    'ext-policy':
      'with ext: an organization server; MCP restricted and plugins read-only by policy (no Turn off on them)',
    'ext-signin-fail': 'with ext: the MCP sign-in ends with exit code 1',
    'ext-own-setup':
      'with ext: the chat runs on the adopted default login (its MCP sign-in and a server’s switch ask once more)',
    'ext-off': 'with ext: the failed server was turned off',
    'ext-noerrors': 'with ext: no plugin load errors',
    'ext-status': 'with ext: m1’s history already holds an mcp_status answer',
    'ext-choices':
      'm1 has per-chat choices (a plugin off, a skill name-only, an agent off, an output style) that wait for the next start',
    'ext-held':
      'with ext: turning a plugin off or on is held by Claude Code (the reload would cost the cache)',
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
    // W3-02b: choices made earlier in this chat; the next start applies them.
    if (world.flags.has('ext-choices'))
      s.add(
        'extensionChoicesChanged',
        {
          kind: 'outputStyle',
          name: 'Explanatory',
          applied: 'nextStart',
          pending: true,
          choices: SEEDED as unknown as Value,
        },
        10,
      );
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
      toggle: async (sessionId, server, on, ownSetupConfirmed) => {
        const s = world.sessions.get(sessionId);
        if (!s) return fail('notFound', 'no such chat');
        // As in the core: the adopted default login asks once more (D5).
        if (world.flags.has('ext-own-setup') && !ownSetupConfirmed)
          return fail('ownSetupConfirm', 'this changes your own Claude Code setup; confirm it first');
        if (world.flags.has('ext-policy') && ['org-search', 'plugin:issue-kit:tracker'].includes(server))
          return fail('policyLocked', 'your organization’s policy manages this MCP server');
        await wait(300);
        const st = stateOf(world, sessionId);
        const change: ExtensionChange = { kind: 'server', name: server, off: !on };
        st.choices = withChange(st.choices, change, server === 'issue-tracker');
        if (!s.running) return ok(chosen(world, s, change, 'nextStart', null));
        if (on) st.off.delete(server);
        else st.off.add(server);
        st.opened = Date.now();
        const read = answer(world, s, 'action');
        return ok(chosen(world, s, change, 'now', read));
      },
      choose: async (sessionId, change) => {
        const s = world.sessions.get(sessionId);
        if (!s) return fail('notFound', 'no such chat');
        if (world.flags.has('ext-policy') && (change.kind === 'plugin' || change.kind === 'skill'))
          return fail('policyLocked', 'your organization manages plugins and skills');
        await wait(250);
        const st = stateOf(world, sessionId);
        st.choices = withChange(st.choices, change, false);
        const live = s.running && (change.kind === 'plugin' || change.kind === 'skill');
        const applied = !live
          ? 'nextStart'
          : change.kind === 'plugin' && world.flags.has('ext-held')
            ? 'held'
            : 'now';
        return ok(chosen(world, s, change, applied, null));
      },
      plugins: async () => {
        await wait(200);
        return ok(INSTALLED.map((p) => ({ ...p })));
      },
      reload: async (sessionId, what, hold) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running) return fail('notRunning', 'no process runs');
        await wait(400);
        const st = stateOf(world, sessionId);
        const held =
          what === 'plugins' &&
          hold &&
          world.flags.has('ext-held') &&
          !same(st.choices.plugins as never, st.running.plugins as never);
        if (what === 'plugins' && !held) st.running = { ...st.running, plugins: { ...st.choices.plugins } };
        const impact = held
          ? { serversAdded: [], serversRemoved: ['plugin:issue-kit:tracker'], lspToolChange: null }
          : null;
        s.emit('extensionsReloaded', {
          what,
          held,
          ...(impact ? { cacheImpact: impact as unknown as Value } : {}),
          ...(what === 'outputStyles'
            ? {
                outputStyle: 'default',
                availableOutputStyles: ['default', 'Explanatory', 'Learning', 'issue-kit:Terse'],
              }
            : {}),
        });
        return ok({ held, cacheImpact: impact, errorCount: 1 });
      },
      restart: async (sessionId) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running) return fail('notRunning', 'no process runs');
        if (s.state === 'working') return fail('chatBusy', 'this chat is working');
        await wait(600);
        s.emit('notification', {
          message:
            'Restarting this chat to apply your extension choices. Approvals you gave in this chat will be asked again.',
          level: 'notice',
          source: 'dardanus',
          code: 'extensionsRestart',
        });
        s.exit(0, true);
        const st = stateOf(world, sessionId);
        st.running = st.choices;
        s.boot();
        s.emit('statusChanged', { state: 'idle' });
        return ok(null);
      },
      reconnect: async (sessionId) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running) return fail('notRunning', 'no process runs');
        await wait(500);
        stateOf(world, sessionId).opened = Date.now();
        return ok(answer(world, s, 'action'));
      },
      signIn: async (sessionId, server, ownSetupConfirmed, onEvent) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running) return fail('notRunning', 'no process runs');
        // As in the core: the adopted default login asks once more (D5).
        if (world.flags.has('ext-own-setup') && !ownSetupConfirmed)
          return fail('ownSetupConfirm', 'this changes your own Claude Code setup; confirm it first');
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
