// The Context panel's Loaded page as data: the rows of each group with
// their marks and words, the details of a server, a skill, a hook and a plugin, hook attribution,
// and the mark of the Context button.

import { describe, expect, it } from 'vitest';
import { EMPTY_CHOICES, type ContextReport, type ExtensionChoices } from '$lib/chat/events';
import { serverViewOf, type LoadedPlugin } from '$lib/chat/events/extensions';
import type { ContextFiles, ContextHook } from '$lib/ipc/bindings';
import { i18n } from '$lib/i18n/index.svelte';
import type { Value } from '$lib/ipc/client';
import { hookTime, seconds, share } from './format';
import {
  agentItems,
  attribute,
  commandText,
  contextMark,
  groupMark,
  hookDetail,
  hookItems,
  instructionItems,
  isPluginId,
  matches,
  pluginDetail,
  pluginItems,
  serverButtons,
  serverDetail,
  serverItems,
  skillDetail,
  skillItems,
  toolCalls,
  toolLines,
  usedSkills,
  type HookRun,
  type ServerInput,
} from './model';

/** The value, or the test fails here. */
const must = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) throw new Error('missing');
  return value;
};

const t = i18n.t;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const view = (row: Record<string, any>) => {
  const v = serverViewOf({ envNames: [], headerNames: [], tools: [], ...row });
  if (!v) throw new Error('no view');
  return v;
};

const FILES: ContextFiles = {
  hooks: [],
  skillsOff: [],
  serversOff: [],
  plugins: [],
  allHooksOff: null,
  problems: [],
};

const input = (over: Partial<ServerInput> = {}): ServerInput => ({
  initServers: [],
  part: { initAt: 0, servers: [], serversAt: 1 },
  choices: EMPTY_CHOICES,
  launched: EMPTY_CHOICES,
  running: true,
  files: FILES,
  ...over,
});

const ISSUE = {
  name: 'issue-tracker',
  status: 'connected',
  source: 'project',
  scope: 'project',
  transport: 'stdio',
  endpoint: { program: 'node', script: 'server.js', argCount: 3 },
  envNames: ['TRACKER_TOKEN', 'TRACKER_URL'],
  connectedAt: new Date(2026, 10, 25, 19, 40).getTime(),
  startedInMs: 2_000,
  tools: [
    { name: 'search_issues', qualified: 'mcp__issue-tracker__search_issues', readOnly: true },
    { name: 'create_issue', qualified: 'mcp__issue-tracker__create_issue' },
  ],
};
const BRIDGE = {
  name: 'plugin:ui-kit:design-bridge',
  status: 'failed',
  source: 'plugin',
  transport: 'stdio',
  endpoint: { program: 'bridge.exe', args: ['--port', '4110'], argCount: 2 },
  failure: { exitCode: 1, reason: 'port 4110 is already in use' },
};

describe('numbers (2.0)', () => {
  it('writes durations, hook times and "where it goes" values as drawn', () => {
    expect(seconds(2_000)).toBe('2.0 s');
    expect(seconds(400)).toBe('0.4 s');
    expect(seconds(64_000)).toBe('1 m 4 s');
    expect(hookTime(41)).toBe('41 ms');
    expect(hookTime(1_800)).toBe('1.8 s');
    // As the chat writes a count of tokens (shortTokens).
    expect([0, 400, 3_100, 12_000, 22_100, 125_000, 1_240_000].map(share)).toEqual([
      '0',
      '400',
      '3.1k',
      '12k',
      '22k',
      '125k',
      '1.2m',
    ]);
  });
});

describe('MCP servers (2.1, 2.2, 2.3)', () => {
  it('marks only problems, words a state that differs, says the usual one unseen; off last', () => {
    const rows = serverItems(
      input({
        part: {
          initAt: 0,
          serversAt: 1,
          servers: [
            view({ name: 'off-here', status: 'connected' }),
            view(ISSUE),
            view({ name: 'database', status: 'needs-auth', source: 'user' }),
            view(BRIDGE),
            view({ name: 'slow', status: 'pending', source: 'local' }),
            view({ name: 'archive', status: 'disabled', source: 'project' }),
            view({ name: 'denied', status: 'disabled', source: 'user' }),
          ],
        },
        choices: { ...EMPTY_CHOICES, serversOff: { 'off-here': false } },
        files: {
          ...FILES,
          serversOff: [{ name: 'denied', scope: { kind: 'user', projectId: null, label: '' } }],
        },
      }),
      t,
    );
    expect(rows.map((r) => [r.name, r.source, r.mark, r.status?.text ?? null, r.unseen, r.state])).toEqual([
      // Connected is the usual state: nothing shows, its name is said.
      ['issue-tracker', 'project', 'none', null, 'Connected', 'connected'],
      // Its amber words, no dot.
      ['database', 'account', 'needsYou', 'Sign in again', null, 'needsAuth'],
      // A failed one says so by its red mark alone.
      ['design-bridge', 'plugin ui-kit', 'failed', null, null, 'failed'],
      // Its word, no spinner.
      ['slow', 'local', 'none', 'starting', null, 'pending'],
      // Turned off here while the process still has it: from the next message.
      ['off-here', null, 'none', 'off', null, 'offNext'],
      ['archive', 'project', 'none', 'off', null, 'offProject'],
      ['denied', 'account', 'none', 'off', null, 'offSettings'],
    ]);
    expect(rows.find((r) => r.name === 'database')?.status?.tone).toBe('attention');
    expect(rows.find((r) => r.name === 'design-bridge')?.status).toBeNull();
  });

  it('keeps a row for a server the chat turned off or on again, by what the process was launched with', () => {
    const off = serverItems(
      input({
        choices: { ...EMPTY_CHOICES, serversOff: { gone: true } },
        launched: { ...EMPTY_CHOICES, serversOff: { gone: true } },
      }),
      t,
    );
    expect(off.map((r) => [r.name, r.state, r.source])).toEqual([['gone', 'offHere', 'project']]);
    const back = serverItems(
      input({
        part: { initAt: 0, serversAt: 1, servers: [view({ name: 'gone', status: 'disabled' })] },
        launched: { ...EMPTY_CHOICES, serversOff: { gone: false } },
      }),
      t,
    );
    expect(back.map((r) => r.state)).toEqual(['onNext']);
    expect(serverButtons(must(back[0]))).toEqual({ left: null, right: 'turnOffHere' });
    // A stopped chat: the choice is simply "off in this chat".
    const stopped = serverItems(
      input({ running: false, choices: { ...EMPTY_CHOICES, serversOff: { x: false } } }),
      t,
    );
    expect(stopped.map((r) => r.state)).toEqual(['offHere']);
  });

  it('offers what each state allows, and nothing for a server off in settings', () => {
    const rows = serverItems(
      input({
        part: {
          initAt: 0,
          serversAt: 1,
          servers: [
            view(ISSUE),
            view({ name: 'db', status: 'needs-auth' }),
            view(BRIDGE),
            view({ name: 'a', status: 'disabled' }),
          ],
        },
      }),
      t,
    );
    expect(rows.map(serverButtons)).toEqual([
      { left: 'reconnect', right: 'turnOffHere' },
      { left: 'signIn', right: 'turnOffHere' },
      { left: 'restart', right: 'turnOffHere' },
      { left: 'turnOn', right: null },
    ]);
    const settings = serverItems(
      input({
        files: {
          ...FILES,
          serversOff: [{ name: 'x', scope: { kind: 'project', projectId: null, label: '' } }],
        },
      }),
      t,
    );
    expect(serverButtons(must(settings[0]))).toEqual({ left: null, right: null });
  });

  it('details a connected server: since, started in, the command and the names of its variables', () => {
    const [row] = serverItems(input({ part: { initAt: 0, serversAt: 1, servers: [view(ISSUE)] } }), t);
    expect(serverDetail(must(row), t).map((r) => [r.key, r.value])).toEqual([
      ['State', 'Connected'],
      ['Running', 'since 19:40, started in 2.0 s'],
      ['Command', 'node server.js, 3 arguments'],
      ['Variables', 'TRACKER_TOKEN, TRACKER_URL'],
    ]);
    const plain = serverItems(
      input({
        part: { initAt: 0, serversAt: 1, servers: [view({ ...ISSUE, startedInMs: null, envNames: [] })] },
      }),
      t,
    );
    expect(serverDetail(must(plain[0]), t).map((r) => r.value)).toEqual([
      'Connected',
      'since 19:40',
      'node server.js, 3 arguments',
      'none',
    ]);
  });

  it('details a failed server with its exit code and reason, and its safe arguments only', () => {
    const [row] = serverItems(input({ part: { initAt: 0, serversAt: 1, servers: [view(BRIDGE)] } }), t);
    const detail = serverDetail(must(row), t);
    expect(detail.map((r) => [r.key, r.value, r.tone ?? 'fg', r.mono ?? false])).toEqual([
      ['State', 'Failed, exit code 1', 'error', false],
      ['Why', 'port 4110 is already in use', 'fg', false],
      ['Command', 'bridge.exe --port 4110', 'fg', true],
      // As drawn: "none" in mono, like the names it stands for.
      ['Variables', 'none', 'fg', true],
    ]);
    // Without a code and a reason; a command whose arguments are not all safe shows their count.
    const bare = view({
      ...BRIDGE,
      failure: null,
      endpoint: { program: 'node', script: 'srv.js', argCount: 1 },
    });
    const [b] = serverItems(input({ part: { initAt: 0, serversAt: 1, servers: [bare] } }), t);
    expect(
      serverDetail(must(b), t)
        .map((r) => r.value)
        .slice(0, 3),
    ).toEqual(['Failed', 'Claude Code gave no reason', 'node srv.js, 1 argument']);
    expect(commandText(view({ name: 'x', endpoint: { program: 'tool.exe', argCount: 0 } }), t)).toBe(
      'tool.exe',
    );
  });

  it('a remote server shows its address and header names; a connector its state only', () => {
    const remote = view({
      name: 'docs',
      status: 'connected',
      transport: 'http',
      endpoint: { origin: 'https://docs.example.invalid' },
      headerNames: ['X-Api-Key'],
    });
    const connector = view({
      name: 'Calendar',
      status: 'needs-auth',
      source: 'claudeai',
      transport: 'claudeai-proxy',
      endpoint: { origin: 'https://mcp.example.invalid' },
    });
    const [r, c] = serverItems(input({ part: { initAt: 0, serversAt: 1, servers: [remote, connector] } }), t);
    expect(serverDetail(must(r), t).map((x) => [x.key, x.value])).toEqual([
      ['State', 'Connected'],
      ['Address', 'https://docs.example.invalid'],
      ['Headers', 'X-Api-Key'],
    ]);
    const bare = view({
      name: 'docs',
      status: 'connected',
      transport: 'http',
      endpoint: { origin: 'https://docs.example.invalid' },
    });
    const [h] = serverItems(input({ part: { initAt: 0, serversAt: 1, servers: [bare] } }), t);
    expect(serverDetail(must(h), t).at(-1)).toMatchObject({ key: 'Headers', value: 'none', mono: true });
    expect(must(c).connector).toBe(true);
    expect(serverDetail(must(c), t).map((x) => x.key)).toEqual(['State']);
  });

  it('lists the tools as reads or writes with this conversation’s calls, subagents included', () => {
    const items = [
      { kind: 'tool', name: 'mcp__issue-tracker__search_issues', durationMs: 300, phase: 'done', input: {} },
      {
        kind: 'subagent',
        children: [
          {
            kind: 'tool',
            name: 'mcp__issue-tracker__search_issues',
            durationMs: 500,
            phase: 'done',
            input: {},
          },
        ],
      },
      {
        kind: 'tool',
        name: 'mcp__issue-tracker__create_issue',
        durationMs: null,
        phase: 'running',
        input: {},
      },
    ];
    const calls = toolCalls(items);
    expect(calls.get('mcp__issue-tracker__search_issues')).toEqual({ count: 2, ms: 800 });
    expect(toolLines(view(ISSUE), calls, t)).toEqual([
      { name: 'search_issues', writes: false, calls: '2 × 0.4 s' },
      { name: 'create_issue', writes: true, calls: '' },
    ]);
  });
});

describe('skills, instructions, agents and plugins (2.1)', () => {
  const report = (over: Partial<ContextReport> = {}): ContextReport => ({
    model: null,
    totalTokens: 0,
    maxTokens: null,
    percentage: null,
    autoCompactThreshold: null,
    autoCompactEnabled: null,
    overLimit: false,
    categories: [],
    memoryFiles: [],
    mcpTools: [],
    mcpInstructions: [],
    agents: [],
    skills: { total: null, included: null, tokens: null, items: [] },
    messageBreakdown: null,
    ...over,
  });

  it('orders skills: loaded, project, account, plugin, built in, off last; words and switches', () => {
    const r = report({
      skills: {
        total: 6,
        included: 6,
        tokens: 600,
        items: [
          { name: 'pdf', source: 'userSettings', pluginName: null, pluginId: null, path: null, tokens: 140 },
          {
            name: 'release-notes',
            source: 'projectSettings',
            pluginName: null,
            pluginId: null,
            path: 'C:\\src\\atlas\\.claude\\skills\\release-notes\\SKILL.md',
            tokens: 120,
          },
          {
            name: 'triage-plus',
            source: 'plugin',
            pluginName: 'issue-kit',
            pluginId: 'issue-kit@market',
            path: null,
            tokens: 90,
          },
          { name: 'simplify', source: 'built-in', pluginName: null, pluginId: null, path: null, tokens: 60 },
          {
            name: 'zeta',
            source: 'projectSettings',
            pluginName: null,
            pluginId: null,
            path: null,
            tokens: 60,
          },
        ],
      },
    });
    const choices: ExtensionChoices = { ...EMPTY_CHOICES, skillsOff: ['zeta'] };
    const timeline = [
      { kind: 'tool', name: 'Skill', input: { skill: 'release-notes' }, durationMs: 1, phase: 'done' },
      { kind: 'user', text: '/triage-plus the flaky tests' },
    ];
    const used = usedSkills(timeline, ['issue-kit:triage-plus', 'release-notes']);
    const items = skillItems(
      {
        init: {
          plugins: [],
          pluginErrors: [],
          skills: ['anthropic-skills:docs', 'issue-kit:triage-plus'],
          agents: [],
          terminalCommands: [],
          outputStyle: null,
          fastModeState: null,
        },
        report: r,
        used,
        choices,
        files: {
          ...FILES,
          skillsOff: [{ name: 'deploy', scope: { kind: 'project', projectId: null, label: '' } }],
        },
      },
      t,
    );
    // Available is usual: no word, said unseen; loaded and off have their words; none is marked.
    expect(items.map((s) => [s.name, s.source, s.status?.text ?? null, s.unseen, s.mark])).toEqual([
      ['release-notes', 'project', 'loaded', null, 'none'],
      ['triage-plus', 'plugin issue-kit', 'loaded', null, 'none'],
      ['docs', 'account', null, 'available', 'none'],
      ['pdf', 'account', null, 'available', 'none'],
      ['simplify', 'built in', null, 'available', 'none'],
      ['deploy', 'project', 'off', null, 'none'],
      ['zeta', 'project', 'off', null, 'none'],
    ]);
    const byName = (n: string) => must(items.find((s) => s.name === n));
    expect(byName('triage-plus').switchable).toBe(false);
    expect(byName('docs').switchable).toBe(false);
    expect(byName('pdf').switchable).toBe(true);
    // Where it comes from stands in its row; its file opens with the detail's button.
    expect(skillDetail(byName('release-notes'), t).map((x) => [x.key, x.value])).toEqual([
      ['State', 'Loaded'],
      ['File', 'C:\\src\\atlas\\.claude\\skills\\release-notes\\SKILL.md'],
      ['In context', '120'],
    ]);
    // A built-in skill has no file; one whose file the CLI did not name says nothing of it.
    expect(byName('simplify').builtIn).toBe(true);
    expect(skillDetail(byName('simplify'), t).map((x) => [x.key, x.value])).toEqual([
      ['State', 'Available'],
      ['File', 'None, built into Claude Code'],
      ['In context', '60'],
    ]);
    expect(skillDetail(byName('pdf'), t).map((x) => x.key)).toEqual(['State', 'In context']);
    expect(skillDetail(byName('zeta'), t)[0]?.value).toBe('Off in this chat');
    expect(skillDetail(byName('deploy'), t)[0]?.value).toBe('Off in settings');
  });

  it('names instruction files by their tail and folder; null before a report', () => {
    expect(instructionItems(null, t)).toBeNull();
    const files = instructionItems(
      report({
        memoryFiles: [
          { path: 'C:\\src\\atlas\\CLAUDE.md', type: 'Project', tokens: 1_800 },
          { path: 'C:\\src\\atlas\\.claude\\rules\\rust.md', type: 'Project', tokens: 400 },
          { path: 'C:\\Users\\<user>\\.claude\\CLAUDE.md', type: 'User', tokens: 220 },
        ],
      }),
      t,
    );
    expect(files?.map((f) => [f.name, f.source, f.title])).toEqual([
      ['CLAUDE.md', 'C:\\src\\atlas', 'C:\\src\\atlas\\CLAUDE.md, 1.8k tokens'],
      ['rules/rust.md', '.claude', 'C:\\src\\atlas\\.claude\\rules\\rust.md, 400 tokens'],
      ['CLAUDE.md', 'your account', 'C:\\Users\\<user>\\.claude\\CLAUDE.md, 220 tokens'],
    ]);
  });

  it('lists agents with their sources', () => {
    const agents = agentItems(
      {
        plugins: [],
        pluginErrors: [],
        skills: [],
        agents: ['reviewer', 'issue-kit:triager'],
        terminalCommands: [],
        outputStyle: null,
        fastModeState: null,
      },
      null,
      report({
        agents: [
          { agentType: 'reviewer', source: 'projectSettings', pluginId: null, path: null, tokens: 400 },
        ],
      }),
      t,
    );
    expect(agents.map((a) => [a.name, a.source])).toEqual([
      ['triager', 'plugin issue-kit'],
      ['reviewer', 'project'],
    ]);
  });

  it('lists plugins without the bridge: loaded, failed, and those this chat turned off', () => {
    const plugins = pluginItems(
      {
        init: {
          plugins: [
            { name: 'issue-kit', own: false, id: 'issue-kit@market', marketplace: 'market', path: null },
            { name: 'ui-kit', own: false, id: 'ui-kit@market', marketplace: 'market', path: null },
            { name: 'monolith-bridge', own: true, id: null, marketplace: null, path: null },
          ],
          pluginErrors: [
            { plugin: 'ui-kit@market', type: null, message: 'design-bridge did not start', path: null },
          ],
          skills: [],
          agents: [],
          terminalCommands: [],
          outputStyle: null,
          fastModeState: null,
        },
        files: { ...FILES, plugins: [{ name: 'issue-kit', version: '1.2.0', from: 'market' }] },
        choices: { ...EMPTY_CHOICES, pluginsOff: ['ship@market'] },
        launched: { ...EMPTY_CHOICES, pluginsOff: ['ship@market'] },
        running: true,
      },
      t,
    );
    expect(plugins.map((p) => [p.name, p.source, p.state, p.mark, p.status?.text ?? null, p.unseen])).toEqual(
      [
        ['issue-kit', '1.2.0', 'loaded', 'none', null, 'Loaded'],
        ['ui-kit', null, 'failed', 'failed', null, null],
        ['ship', null, 'offHere', 'none', 'off', null],
      ],
    );
    expect(pluginDetail(must(plugins[1]), t).map((x) => [x.key, x.value])).toEqual([
      ['State', 'Failed'],
      ['Why', 'design-bridge did not start'],
      ['From', 'market'],
    ]);
  });

  const init = (
    plugins: LoadedPlugin[],
    errors: string[],
  ): NonNullable<Parameters<typeof pluginItems>[0]['init']> => ({
    plugins,
    pluginErrors: errors.map((plugin) => ({
      plugin,
      type: 'hooks-invalid',
      message: 'bad hooks',
      path: null,
    })),
    skills: [],
    agents: [],
    terminalCommands: [],
    outputStyle: null,
    fastModeState: null,
  });
  const loadedKit: LoadedPlugin = { name: 'kit', own: false, id: 'kit@m', marketplace: 'm', path: null };
  const items = (i: ReturnType<typeof init>, off: string[] = []) =>
    pluginItems(
      {
        init: i,
        files: FILES,
        choices: { ...EMPTY_CHOICES, pluginsOff: off },
        launched: EMPTY_CHOICES,
        running: true,
      },
      t,
    );

  it('one row per plugin, whether its load error names it by its id or by its name', () => {
    for (const named of ['kit', 'kit@m']) {
      const rows = items(init([loadedKit], [named]));
      expect(rows.map((p) => [p.key, p.plugin, p.state, p.why])).toEqual([
        ['plugin:kit@m', 'kit@m', 'failed', 'bad hooks'],
      ]);
    }
  });

  it('a plugin that only failed, by its name, has no id a choice could name', () => {
    const rows = items(init([], ['broken-kit']));
    expect(rows.map((p) => [p.key, p.plugin, p.name, p.state])).toEqual([
      ['plugin:broken-kit', null, 'broken-kit', 'failed'],
    ]);
    // By its id it has one; a choice the core would refuse is not listed.
    const named = items(init([], ['broken-kit@m']), ['broken-kit', 'x@inline']);
    expect(named.map((p) => [p.key, p.plugin, p.from])).toEqual([
      ['plugin:broken-kit@m', 'broken-kit@m', 'm'],
    ]);
    // A loaded plugin without a marketplace id (a folder of its own) neither.
    const own = items(init([{ ...loadedKit, id: null, marketplace: null }], ['kit@m']));
    expect(own.map((p) => [p.plugin, p.state])).toEqual([[null, 'failed']]);
  });

  it('matches the core’s plugin ids', () => {
    expect(['kit@m', 'a.b_c-d@market-1'].map(isPluginId)).toEqual([true, true]);
    expect(['kit', '@m', 'kit@', 'kit@inline', 'k it@m', `${'k'.repeat(101)}@m`].map(isPluginId)).toEqual(
      Array(6).fill(false),
    );
  });
});

describe('hooks (2.1; 6.1 attribution)', () => {
  const hook = (id: string, event: string, matcher: string | null, label: string): ContextHook => ({
    id,
    event,
    matcher,
    label,
    kind: 'command',
    argCount: 0,
    scope: { kind: 'project', projectId: null, label: '' },
    file: '.claude\\settings.json',
  });
  const run = (
    id: string,
    name: string,
    at: number,
    outcome: HookRun['outcome'] = 'success',
    process = 1,
  ): HookRun => ({
    id,
    event: must(name.split(':')[0]),
    name,
    outcome,
    exitCode: outcome === 'success' ? 0 : outcome === 'blocked' ? 2 : 1,
    startedAt: at,
    durationMs: 41,
    process,
    order: null,
  });

  it('matches literals, alternatives and the safe pattern subset; any other pattern counts', () => {
    expect(matches(null, 'Write')).toBe(true);
    expect(matches('*', 'Write')).toBe(true);
    expect(matches('Write|Edit', 'Edit')).toBe(true);
    expect(matches('Write|Edit', 'Bash')).toBe(false);
    expect(matches('mcp__issue.*', 'mcp__issue-tracker__search')).toBe(true);
    expect(matches('^Notebook.*$', 'Bash')).toBe(false);
    // Never run as a regular expression: a pattern outside the subset matches.
    expect(matches('(a+)+$', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!')).toBe(true);
  });

  it('gives one handler exactly, and the k-th run of a burst to the k-th handler', () => {
    const a = hook('a', 'PreToolUse', 'Write', 'a.ps1');
    const b = hook('b', 'PreToolUse', 'Write|Edit', 'b.ps1');
    const only = hook('c', 'PostToolUse', 'Edit', 'c.ps1');
    const runs = [
      run('r1', 'PreToolUse:Write', 1_000),
      run('r2', 'PreToolUse:Write', 1_010),
      run('r3', 'PostToolUse:Edit', 1_020),
      run('r4', 'PreToolUse:Write', 5_000),
    ];
    const owner = attribute([a, b, only], runs);
    expect(runs.map((r) => owner.get(r)?.id ?? null)).toEqual(['a', 'b', 'c', 'a']);
  });

  it('rows: never run, worked, failed (red), blocked; a run without a handler; files that cannot be read', () => {
    const files: ContextFiles = {
      ...FILES,
      hooks: [
        hook('a', 'PreToolUse', 'Write', 'check-path.ps1'),
        hook('b', 'PostToolUse', 'Write', 'format.ps1'),
        hook('c', 'SessionStart', null, 'context.ps1'),
      ],
    };
    const { items, namer } = hookItems(
      {
        files,
        runs: [
          run('r1', 'PreToolUse:Write', 1),
          run('r2', 'PostToolUse:Write', 2, 'failed'),
          run('r3', 'PreToolUse:Bash', 3, 'blocked'),
        ],
      },
      t,
    );
    // Worked and not run yet are usual; a block is the hook doing its work: a word, not amber.
    expect(items.map((h) => [h.name, h.source, h.mark, h.status?.text ?? null, h.unseen])).toEqual([
      ['check-path.ps1', 'PreToolUse', 'none', null, 'Worked'],
      ['format.ps1', 'PostToolUse', 'failed', null, null],
      ['context.ps1', 'SessionStart', 'none', null, 'Not run yet'],
      ['PreToolUse Bash', null, 'none', 'blocked', null],
    ]);
    expect(namer({ id: 'r1', event: 'PreToolUse', name: 'PreToolUse:Write' })).toBe('check-path.ps1');
    expect(namer({ id: 'r3', event: 'PreToolUse', name: 'PreToolUse:Bash' })).toBe('Bash');
    const failed = hookDetail(must(items[1]), 'formatter not found', t);
    expect(failed.map((x) => [x.key, x.value])).toEqual([
      ['State', 'Failed, exit code 1'],
      ['Why', 'formatter not found'],
      ['Last run', expect.stringMatching(/^\d\d:\d\d:\d\d, took 41 ms$/u)],
      ['Matches', 'Write'],
      ['Command', 'format.ps1'],
      ['From', 'project, .claude\\settings.json'],
    ]);
    expect(hookDetail(must(items[3]), null, t)[0]?.value).toBe('Blocked the call, exit code 2');
    expect(hookDetail(must(items[2]), null, t)[0]?.value).toBe('Not run yet');
    const off = hookItems(
      { files: { ...files, allHooksOff: { kind: 'user', projectId: null, label: '' } }, runs: [] },
      t,
    );
    expect(off.items.map((h) => [h.mark, h.status?.text ?? null])).toEqual([
      ['none', 'off'],
      ['none', 'off'],
      ['none', 'off'],
    ]);
    expect(hookDetail(must(off.items[0]), null, t)[0]?.value).toBe('Off, all hooks are off');
  });
});

describe('a group’s mark', () => {
  it('shows only while the group is folded and holds a problem, amber over red', () => {
    const rows = (...marks: ('failed' | 'needsYou' | 'none')[]) => marks.map((mark) => ({ mark }));
    expect(groupMark(rows('none', 'failed', 'needsYou'), false)).toBe('needsYou');
    expect(groupMark(rows('none', 'failed'), false)).toBe('failed');
    expect(groupMark(rows('none', 'none'), false)).toBeUndefined();
    // Open, its rows say it.
    expect(groupMark(rows('failed', 'needsYou'), true)).toBeUndefined();
  });
});

describe('the Context button’s mark (2.0)', () => {
  const session = (servers: Value[], errors: string[] = [], runs: HookRun[] = []) =>
    ({
      running: true,
      init: { mcpServers: [] },
      parts: {
        extensions: {
          initAt: 0,
          servers: servers.map((s) => must(serverViewOf(s))),
          serversAt: 1,
          choices: EMPTY_CHOICES,
          launched: EMPTY_CHOICES,
          loaded: {
            plugins: [],
            pluginErrors: errors.map((plugin) => ({ plugin, type: null, message: null, path: null })),
            skills: [],
            agents: [],
            terminalCommands: [],
            outputStyle: null,
            fastModeState: null,
          },
        },
        context: { files: null, hookRuns: runs },
      },
    }) as never;

  it('needsYou for a sign-in wins over failed; failed for a server, a plugin or a hook; else none', () => {
    expect(contextMark({ session: null })).toBeNull();
    expect(contextMark({ session: session([{ name: 'a', status: 'connected' }]) })).toBeNull();
    expect(
      contextMark({
        session: session([
          { name: 'a', status: 'failed' },
          { name: 'b', status: 'needs-auth' },
        ]),
      }),
    ).toBe('needsYou');
    expect(contextMark({ session: session([{ name: 'a', status: 'failed' }]) })).toBe('failed');
    expect(contextMark({ session: session([], ['ui-kit@market']) })).toBe('failed');
    const failedRun: HookRun = {
      id: 'r',
      event: 'PostToolUse',
      name: 'PostToolUse:Write',
      outcome: 'failed',
      exitCode: 1,
      startedAt: 1,
      durationMs: 1,
      process: 1,
      order: null,
    };
    expect(contextMark({ session: session([], [], [failedRun]) })).toBe('failed');
    // It follows the state: the same hook working again clears it.
    expect(
      contextMark({
        session: session([], [], [failedRun, { ...failedRun, id: 's', outcome: 'success', startedAt: 2 }]),
      }),
    ).toBeNull();
  });
});
