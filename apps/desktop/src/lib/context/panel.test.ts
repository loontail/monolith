// The Context panel as it renders: every group's loading, empty and
// error states in place, the process line with Start, a server's detail with its safe arguments,
// the home with its list by size, the Log; and the words it uses.

import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { describe, expect, it } from 'vitest';
import { serverViewOf } from '$lib/chat/events/extensions';
import { chatEvent } from '$lib/chat/events';
import LoadedPage from '$lib/components/context/LoadedPage.svelte';
import LogHarness from '$lib/components/context/LogHarness.svelte';
import ContextView from '$lib/components/context/ContextView.svelte';
import SessionPage from '$lib/components/context/SessionPage.svelte';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { en } from '$lib/i18n/en';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { layout, sessions } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat as listItem } from '$lib/testing';
import type { ContextPage } from './pages';
import { ContextReads } from './reads';

/** The value, or the test fails here. */
const must = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) throw new Error('missing');
  return value;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (component: Component<any>, props: Record<string, unknown> = {}) =>
  render(SlotHarness, { props: { component, props } }).body;
const words = (html: string) =>
  html
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/gu, ' ')
    .replace(/&amp;/gu, '&')
    .replace(/\s+/gu, ' ')
    .trim();
const reads = new ContextReads({ files: () => {}, mcp: async () => null, usage: () => {} });

let seq = 0;
const ev = (kind: string, payload: Record<string, Value> = {}): SessionEvent => ({
  seq: ++seq,
  ts: 1_700_000_000_000 + seq * 1000,
  sessionId: 's1',
  turnId: null,
  itemId: null,
  kind: { type: 'other', value: kind } as SessionEvent['kind'],
  payload,
  source: 'stream',
  raw: null,
});

function session(running = true): LiveSession {
  const s = new LiveSession('s1', (run) => run());
  s.running = running;
  s.state = running ? 'idle' : 'exited';
  return s;
}

function loaded(s: LiveSession): LiveSession {
  s.init = {
    model: 'claude-opus-5-5',
    permissionMode: 'default',
    cwd: 'C:\\src\\atlas',
    commands: [],
    tools: [],
    mcpServers: [],
    effort: null,
  };
  const ext = s.parts.extensions;
  ext.loaded = {
    plugins: [],
    pluginErrors: [],
    skills: [],
    agents: [],
    terminalCommands: [],
    outputStyle: null,
    fastModeState: null,
  };
  ext.serversAt = 1;
  ext.servers = [
    must(
      serverViewOf({
        name: 'issue-tracker',
        status: 'connected',
        source: 'project',
        endpoint: { program: 'node', script: 'server.js', argCount: 3 },
        envNames: ['TRACKER_TOKEN'],
        tools: [{ name: 'search_issues', qualified: 'mcp__issue-tracker__search_issues', readOnly: true }],
      }),
    ),
    must(
      serverViewOf({
        name: 'plugin:ui-kit:design-bridge',
        status: 'failed',
        source: 'plugin',
        endpoint: { program: 'bridge.exe', args: ['--port', '4110'], argCount: 2 },
        failure: { exitCode: 1, reason: 'port 4110 is already in use' },
      }),
    ),
  ];
  s.parts.context.files = {
    hooks: [],
    skillsOff: [],
    serversOff: [],
    plugins: [],
    allHooksOff: null,
    problems: [],
  };
  return s;
}

const ALL = ['mcp', 'skills', 'instructions', 'hooks', 'agents', 'plugins'];
const loadedTab = (s: LiveSession, open = ALL) => {
  layout.setContext({ open });
  return show(LoadedPage, { session: s, chat: listItem('s1', 'p1'), reads });
};

describe('Loaded (2.1)', () => {
  it('draws the groups in order, with the words of their rows', () => {
    const html = words(loadedTab(loaded(session())));
    const order = ['MCP servers', 'Skills', 'Instructions', 'Hooks', 'Agents', 'Plugins', 'Manage tools'];
    const at = order.map((w) => html.indexOf(w));
    expect(at.every((x) => x >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).toContain('issue-tracker project');
    // A failed one: its red mark, no word.
    expect(html).toContain('design-bridge plugin ui-kit Skills');
    // Empty groups say so in place.
    expect(html).toContain('No skills');
    expect(html).toContain('No hooks');
    expect(html).toContain('No plugins');
    // The process runs: no line about it.
    expect(html).not.toContain('data-process');
  });

  it('a failed server’s detail: the exit code, the reason and its safe arguments, Restart and Turn off here', () => {
    const s = loaded(session());
    s.parts.context.openItem = 'server:plugin:ui-kit:design-bridge';
    const html = loadedTab(s);
    const text = words(html);
    expect(text).toContain('State Failed, exit code 1');
    expect(text).toContain('Why port 4110 is already in use');
    expect(text).toContain('Command bridge.exe --port 4110');
    expect(html).toContain('data-server-action="restart"');
    expect(html).toContain('data-server-action="turnOffHere"');
  });

  it('a connected server shows the count of arguments that are not all safe, never their values', () => {
    const s = loaded(session());
    s.parts.context.openItem = 'server:issue-tracker';
    const text = words(loadedTab(s));
    expect(text).toContain('Command node server.js, 3 arguments');
    expect(text).toContain('Variables TRACKER_TOKEN');
    expect(text).toContain('search_issues reads');
  });

  it('every group reads, is empty, or failed in place', () => {
    // The process starts: every group is read.
    const starting = session();
    starting.state = 'starting';
    // Each with its spinner, which a screen reader hears as Loading.
    const reading = words(loadedTab(starting));
    expect(reading.match(/Loading…/gu)?.length).toBe(6);
    // Folded groups draw no rows.
    expect(words(loadedTab(starting, ['mcp'])).match(/Loading…/gu)?.length).toBe(1);
    // Failures: the panel's read, the files, the context read; each with Try again.
    const failed = loaded(session());
    failed.parts.extensions.servers = [];
    failed.parts.extensions.viewError = { kind: 'platform', code: null, message: 'timed out' };
    failed.parts.context.files = null;
    failed.parts.context.filesError = { kind: 'refused', code: 'slowFiles', message: 'slow' };
    const text = words(loadedTab(failed));
    expect(text).toContain('Claude Code did not answer Try again');
    expect(text).toContain('The settings files were not read Try again');
    // Before the first message: the groups say what they know, nothing asks to start the chat.
    const fresh = session(false);
    fresh.state = null;
    const html = loadedTab(fresh);
    expect(html).not.toContain('data-process');
    expect(words(html)).toContain('MCP servers Not reported yet');
  });

  it('before the init: what the launch reads told, and no endless spinner', () => {
    // Ready, no init yet (it comes with the first message), the panel's read on its way.
    const s = session();
    s.parts.context.files = { ...must(loaded(session()).parts.context.files) };
    s.parts.extensions.viewing = true;
    const asking = words(loadedTab(s));
    expect(asking.match(/Loading…/gu)?.length).toBe(1);
    expect(asking).toMatch(/MCP servers Loading…/u);
    // It answered with no servers; the context report and the catalog came; plugins wait for an init.
    s.parts.extensions.viewing = false;
    s.parts.extensions.servers = [];
    s.parts.extensions.serversAt = 2;
    s.parts.extensions.catalog = { agents: [], outputStyle: null, outputStyles: [], fastModeState: null };
    s.timeline.apply([
      must(
        chatEvent(
          ev('contextUsageReported', {
            totalTokens: 9_000,
            maxTokens: 200_000,
            categories: [],
            memoryFiles: [],
            skills: { items: [] },
            agents: [],
          }),
        ),
      ),
    ]);
    const told = words(loadedTab(s));
    expect(told).not.toContain('Loading…');
    expect(told).toContain('No MCP servers');
    expect(told).toContain('No skills');
    expect(told).toContain('No instruction files');
    expect(told).toContain('No agents');
    expect(told).toMatch(/Plugins Not reported yet/u);
    // Nothing on its way and nothing told: not reported; only the files are read.
    const quiet = words(loadedTab(session()));
    expect(quiet.match(/Loading…/gu)?.length).toBe(1);
    expect(quiet).toMatch(/Hooks Loading…/u);
    expect(quiet).toMatch(/MCP servers Not reported yet/u);
  });

  it('the hooks say why their files were not read, also under the runs they show', () => {
    const s = loaded(session());
    s.parts.context.files = null;
    s.parts.context.filesError = { kind: 'refused', code: 'slowFiles', message: 'slow' };
    s.parts.context.hookRuns = [
      {
        id: 'r1',
        event: 'PreToolUse',
        name: 'PreToolUse:Edit',
        outcome: 'success',
        exitCode: 0,
        startedAt: 1,
        durationMs: 41,
        process: 1,
        order: null,
      },
    ];
    const html = loadedTab(s);
    const hooks = words(html.slice(html.indexOf('data-group="hooks"'), html.indexOf('data-group="agents"')));
    expect(hooks).toContain('PreToolUse Edit');
    expect(hooks).toContain('The settings files were not read Try again');
  });

  it('a stopped chat keeps what it knew and says nothing of its process; one that starts says so', () => {
    const s = loaded(session(false));
    s.parts.context.starts = 1;
    const html = loadedTab(s);
    expect(html).not.toContain('data-process');
    expect(words(html)).not.toMatch(/not running|\bStart\b/u);
    expect(words(html)).toContain('issue-tracker project');
    // A message started it again.
    s.running = true;
    s.state = 'starting';
    expect(words(loadedTab(s))).toContain('Starting');
  });

  it('a stopped chat offers no button that needs its process', () => {
    const s = loaded(session(false));
    s.parts.context.openItem = 'server:plugin:ui-kit:design-bridge';
    const html = loadedTab(s);
    expect(html).not.toContain('data-server-action="restart"');
    expect(html).toContain('data-server-action="turnOffHere"');
    expect(words(html)).not.toContain('not running');
    // The same detail of a chat that runs has Restart.
    const running = loaded(session());
    running.parts.context.openItem = 'server:plugin:ui-kit:design-bridge';
    expect(loadedTab(running)).toContain('data-server-action="restart"');
  });

  it('Session: the chat’s facts', () => {
    const s = loaded(session());
    s.timeline.apply([
      must(chatEvent(ev('processStarted', { cliVersion: '2.1.330', addDirs: ['C:\\src\\shared'] }))),
      must(chatEvent(ev('processStarted', { cliVersion: '2.1.330', resumed: true }))),
      must(chatEvent(ev('settingsReported', { effort: 'medium', sources: ['account', 'project', 'local'] }))),
    ]);
    const part = s.parts.context;
    part.firstStart = new Date(2026, 10, 25, 19, 40).getTime();
    part.resumes = 1;
    part.cliVersion = '2.1.330';
    part.addDirs = ['C:\\src\\shared'];
    part.sources = ['account', 'project', 'local'];
    const text = words(show(SessionPage, { session: s, chat: listItem('s1', 'p1') }));
    // No way back or title: the page starts with its facts, the header names it.
    expect(text).toMatch(/^Model Opus 5\.5 /u);
    expect(text).toContain('Claude Code 2.1.330');
    expect(text).toContain('Started 19:40, resumed once');
    expect(text).toContain('Settings read from account, project, local');
    expect(text).toContain('Extra folders shared');
    expect(text).toContain('Folder C:\\src\\atlas');
    expect(text).toContain('Permissions Ask first');
    // Without folders of its own: no line that says none.
    part.addDirs = [];
    const plain = words(show(SessionPage, { session: s, chat: listItem('s1', 'p1') }));
    expect(plain).toContain('Folder C:\\src\\atlas');
    expect(plain).not.toMatch(/Extra folders|none/u);
  });
});

/** The panel at a page, as the window shows it. */
const panelAt = (s: LiveSession, page: ContextPage): string => {
  layout.setContext({ page });
  try {
    return show(ContextView, { context: { projectId: 'p1', chat: listItem('s1', 'p1'), session: s } });
  } finally {
    layout.setContext({ page: 'home' });
  }
};

/** A context report of 42k of 200k, compacting at 167k. */
const report42 = () =>
  must(
    chatEvent(
      ev('contextUsageReported', {
        totalTokens: 42_000,
        maxTokens: 200_000,
        autoCompactThreshold: 167_000,
        autoCompactEnabled: true,
        categories: [
          { id: 'messages', name: 'Messages', tokens: 22_100, kind: 'used' },
          { id: 'system_tools', name: 'System tools', tokens: 12_000, kind: 'used' },
          { id: 'system_prompt', name: 'System prompt', tokens: 3_100, kind: 'used' },
          { id: 'memory_files', name: 'Memory files', tokens: 1_500, kind: 'used' },
          { id: 'custom_agents', name: 'Custom agents', tokens: 400, kind: 'used' },
          { id: 'free_space', name: 'Free space', tokens: 125_000, kind: 'free' },
          { id: 'autocompact_buffer', name: 'Buffer', tokens: 33_000, kind: 'buffer' },
        ],
        memoryFiles: [{ path: 'C:\\src\\atlas\\CLAUDE.md', type: 'Project', tokens: 1_500 }],
        agents: [{ agentType: 'reviewer', source: 'projectSettings', tokens: 400 }],
      }),
    ),
  );

describe('the home (review 4-1 item 1)', () => {
  it('the home: how much is used, the bar, everything in it by size, and quiet links; nothing amber', () => {
    const s = session();
    s.timeline.apply([report42()]);
    const html = panelAt(s, 'home');
    const text = words(html);
    expect(text).toMatch(
      new RegExp(
        '^42k of 200k used Compact now compacts here ' +
          'Conversation 22k Built-in tools 12k Built-in instructions 3.1k ' +
          'CLAUDE.md Instruction file · project 1.5k reviewer Agent · project 400$',
        'u',
      ),
    );
    // Nothing at its foot: the header's menu picks the other pages.
    expect(html).not.toMatch(/data-opens|<nav|\sdata-foot[\s>]/u);
    // Each row in the colour of its part of the bar; a file's row opens it.
    expect(html).toMatch(/class="swatch conversation/u);
    expect(html).toMatch(/<button[^>]*data-size="file:C:\\src\\atlas\\CLAUDE\.md"/u);
    // No page of its own, one Compact: Compact now, beside the figure, which only opens its dialog.
    expect(text).not.toMatch(/Everything by size|Compact…/u);
    expect(html.match(/data-compact-now/gu)?.length).toBe(1);
    // No problems: no "Needs you"; far from the limit: no amber and no Compact now… of its own.
    expect(text).not.toContain('Needs you');
    expect(html).not.toContain('text-attention');
    expect(html).not.toContain('data-space-compact');
    expect(html).toContain('aria-valuetext="42k of 200k, compacts at 167k"');
    // Where it compacts: the tick and what is kept past it start at one place, its name ends there.
    expect(html).toMatch(/<i class="kept[^>]*style="left: 83\.5%;"/u);
    expect(html).toMatch(/<i class="tick[^>]*style="left: 83\.5%; width: 2px;"/u);
    expect(html).toMatch(/<span[^>]*data-space-mark[^>]*style="width: calc\(83\.5% \+ 2px\);"/u);
    // The CLI's own names for its kinds stay out of it.
    expect(text).not.toMatch(/System tools|System prompt|Messages|Memory files|Claude Code/u);
  });

  it('near the limit: the figure in amber, what is left before it compacts, and Compact now…', () => {
    const s = session();
    s.timeline.apply([report42()]);
    // A turn after the report.
    s.timeline.usage = {
      ...s.timeline.usage,
      contextTokens: 155_000,
      contextWindow: 200_000,
      contextAt: 1e15,
    };
    const html = panelAt(s, 'home');
    expect(words(html)).toMatch(
      /^155k of 200k used compacts here 12k left before it compacts on its own Compact now…/u,
    );
    expect(html).toMatch(/text-page[^"]*text-attention/u);
    // The conversation took what the turn added since the report, and leads the list.
    expect(words(html)).toContain('Compact now… Conversation 138k');
    // Nothing to compact yet: the button says why.
    expect(html).toMatch(
      /data-space-compact[^>]*aria-disabled="true"|aria-disabled="true"[^>]*data-space-compact/u,
    );
    // One Compact on the home: Compact now… takes the place of the one beside the figure.
    expect(html).not.toContain('data-compact-now');
    expect(words(html).match(/Compact now/gu)?.length).toBe(1);
    // While it compacts it says so, and Compact now is back beside the figure, saying why it waits.
    s.parts.context.compacting = true;
    const busy = panelAt(s, 'home');
    expect(words(busy)).toMatch(/^155k of 200k used Compact now compacts here Compacting Conversation/u);
    expect(busy).not.toContain('data-space-compact');
    expect(busy).toMatch(
      /data-compact-now[^>]*aria-disabled="true"|aria-disabled="true"[^>]*data-compact-now/u,
    );
  });

  it('"Needs you": a line each, in the words of its kind, with what its button does', () => {
    const s = loaded(session());
    s.parts.extensions.servers = [
      ...(s.parts.extensions.servers ?? []),
      must(serverViewOf({ name: 'docs', status: 'needs-auth', source: 'project', tools: [] })),
    ];
    const text = words(panelAt(s, 'home'));
    expect(text).toContain(
      'Needs you 2 docs server not signed in Sign in design-bridge server stopped, exit code 1 Restart',
    );
    // The heading says who it needs; the lines do not say it again.
    expect(text.match(/needs you/giu)?.length).toBe(1);
  });

  it('before any answer: not reported; while reading, a spinner; a read that failed offers Try again', () => {
    expect(words(panelAt(session(false), 'home'))).toMatch(/^Not reported yet$/u);
    // Running, the read on its way: a spinner; the CLI did not answer it: why, and Try again.
    const running = session();
    sessions.usage.viewing.add('s1');
    try {
      expect(words(panelAt(running, 'home'))).toMatch(/^Loading…$/u);
    } finally {
      sessions.usage.viewing.delete('s1');
    }
    sessions.usage.viewErrors.set('s1', { kind: 'refused', code: 'controlRequestRefused', message: 'no' });
    try {
      const text = words(panelAt(running, 'home'));
      expect(text).toContain('The CLI did not say what the context holds Try again');
      expect(text).not.toContain('Loading…');
    } finally {
      sessions.usage.viewErrors.delete('s1');
    }
    // A turn told how full it is, before a report: the figure and one part of the bar, calmly.
    const turned = session();
    turned.timeline.usage = {
      ...turned.timeline.usage,
      contextTokens: 30_000,
      contextWindow: 200_000,
      contextAt: 1,
    };
    const html = panelAt(turned, 'home');
    expect(words(html)).toMatch(/^30k of 200k used Compact now$/u);
    expect(html).toContain('data-part="used"');
  });
});

describe('Log (2.6)', () => {
  it('draws the lines, the filter and Copy; an empty log says so', () => {
    const empty = words(render(LogHarness, { props: { session: session(), scroller: null } }).body);
    expect(empty).toContain('All Problems');
    expect(empty).toContain('Nothing yet');
    const s = session();
    for (const e of [
      ev('processStarted', { cliVersion: '2.1.330' }),
      ev('hookRun', {
        hookId: 'h',
        event: 'PostToolUse',
        name: 'PostToolUse:Write',
        outcome: 'failed',
        exitCode: 1,
      }),
    ])
      s.parts.context.project(must(chatEvent(e)));
    const html = render(LogHarness, { props: { session: s, scroller: null } }).body;
    expect(html).toContain('role="log"');
    expect(words(html)).toContain('session Started, Claude Code 2.1.330');
    expect(words(html)).toContain('hook PostToolUse Write, exit 1');
    expect(words(html)).toContain('Copy');
  });
});

describe('words (5)', () => {
  it('every word of the panel is used, and the panel’s old words are gone', () => {
    const sources = Object.values(
      import.meta.glob<string>(['../**/*.{svelte,ts}', '!../**/*.test.ts', '!../i18n/**'], {
        query: '?raw',
        import: 'default',
        eager: true,
      }),
    ).join('\n');
    const dynamic = ['ctx.kind.', 'ctx.log.denied.'];
    const unused = Object.keys(en).filter(
      (k) => k.startsWith('ctx.') && !sources.includes(`'${k}'`) && !dynamic.some((d) => k.startsWith(d)),
    );
    expect(unused).toEqual([]);
    for (const gone of [
      'panel.usage',
      'panel.extensions',
      'panel.folders',
      'usage.ring.label',
      'extensions.summary',
      'lifecycle.compact',
    ])
      expect(
        Object.keys(en).filter((k) => k.startsWith(gone)),
        gone,
      ).toEqual([]);
  });
});
