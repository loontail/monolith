// The Context panel as it renders: every group's loading, empty and
// error states in place, the process line with Start, a server's detail with its safe arguments,
// the Usage page, the Log; and the words it uses.

import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { describe, expect, it } from 'vitest';
import { serverViewOf } from '$lib/chat/events/extensions';
import { chatEvent } from '$lib/chat/events';
import LoadedPage from '$lib/components/context/LoadedPage.svelte';
import LogPage from '$lib/components/context/LogPage.svelte';
import UsagePage from '$lib/components/context/UsagePage.svelte';
import ContextActions from '$lib/components/context/ContextActions.svelte';
import SessionPage from '$lib/components/context/SessionPage.svelte';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { en } from '$lib/i18n/en';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { layout, sessions } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat as listItem } from '$lib/testing';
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
/** The pages' moves, which these tests do not take. */
const onopen = () => {};
const onback = () => {};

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
  return show(LoadedPage, { session: s, chat: listItem('s1', 'p1'), reads, onback });
};

describe('Loaded (2.1)', () => {
  it('draws the groups in order, with the words of their rows', () => {
    const html = words(loadedTab(loaded(session())));
    const order = ['MCP servers', 'Skills', 'Instructions', 'Hooks', 'Agents', 'Plugins', 'Manage tools'];
    const at = order.map((w) => html.indexOf(w));
    expect(at.every((x) => x >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).toContain('issue-tracker project');
    expect(html).toContain('design-bridge plugin ui-kit Failed');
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
    const reading = words(loadedTab(starting));
    expect(reading.match(/Reading/gu)?.length).toBe(6);
    // Folded groups draw no rows.
    expect(words(loadedTab(starting, ['mcp'])).match(/Reading/gu)?.length).toBe(1);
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

  it('before the init: what the launch reads told, and no endless Reading', () => {
    // Ready, no init yet (it comes with the first message), the panel's read on its way.
    const s = session();
    s.parts.context.files = { ...must(loaded(session()).parts.context.files) };
    s.parts.extensions.viewing = true;
    const asking = words(loadedTab(s));
    expect(asking.match(/Reading/gu)?.length).toBe(1);
    expect(asking).toMatch(/MCP servers Reading/u);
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
    expect(told).not.toContain('Reading');
    expect(told).toContain('No MCP servers');
    expect(told).toContain('No skills');
    expect(told).toContain('No instruction files');
    expect(told).toContain('No agents');
    expect(told).toMatch(/Plugins Not reported yet/u);
    // Nothing on its way and nothing told: not reported; only the files are read.
    const quiet = words(loadedTab(session()));
    expect(quiet.match(/Reading/gu)?.length).toBe(1);
    expect(quiet).toMatch(/Hooks Reading/u);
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
    const text = words(show(SessionPage, { session: s, chat: listItem('s1', 'p1'), onback }));
    expect(text).toMatch(/^Context Session /u);
    expect(text).toContain('Claude Code 2.1.330');
    expect(text).toContain('Started 19:40, resumed once');
    expect(text).toContain('Settings read from account, project, local');
    expect(text).toContain('Extra folders shared');
    expect(text).toContain('Folder C:\\src\\atlas');
    expect(text).toContain('Permissions Ask first');
  });
});

describe('Usage (2.5)', () => {
  it('Used, where it goes and the tokens by model; Compact now waits for a turn', () => {
    const s = session();
    s.init = {
      model: null,
      permissionMode: null,
      cwd: null,
      commands: [],
      tools: [],
      mcpServers: [],
      effort: null,
    };
    s.timeline.apply([
      must(
        chatEvent(
          ev('contextUsageReported', {
            totalTokens: 42_000,
            maxTokens: 200_000,
            autoCompactThreshold: 167_000,
            autoCompactEnabled: true,
            categories: [
              { id: 'messages', name: 'Messages', tokens: 22_100, kind: 'used' },
              { id: 'custom_agents', name: 'Custom agents', tokens: 400, kind: 'used' },
              { id: 'free_space', name: 'Free space', tokens: 125_000, kind: 'free' },
              { id: 'autocompact_buffer', name: 'Buffer', tokens: 33_000, kind: 'buffer' },
            ],
          }),
        ),
      ),
    ]);
    const html = show(UsagePage, { session: s, onopen, onback });
    const text = words(html);
    expect(text).toMatch(/^Context Usage 42k 21% of 200k · compacts at 167k Used 21%/u);
    expect(text).toContain('Used 21%');
    expect(text).toContain('Messages 22.1k');
    expect(text).toContain('Agents 0.4k');
    expect(text).not.toContain('Free space');
    expect(text).toContain('No answers yet');
    // Messages hold almost all of it: a share, not a warning (only Used has the attention tone).
    expect(html).not.toContain('bg-attention-fill');
    // The consumers' rows open their pages; Compact now is the panel header's, and says why it
    // cannot be pressed yet: nothing to compact.
    expect(html).toContain('data-opens="usage:messages"');
    expect(html).toContain('data-opens="usage:custom_agents"');
    expect(html).not.toContain('data-compact-now');
    const header = show(ContextActions, {
      context: { projectId: 'p1', chat: listItem('s1', 'p1'), session: s },
    });
    expect(header).toMatch(
      /data-compact-now[^>]*aria-disabled="true"|aria-disabled="true"[^>]*data-compact-now/u,
    );
  });

  it('before any answer: not reported; a read that failed offers Try again', () => {
    const s = session(false);
    expect(words(show(UsagePage, { session: s, onopen, onback }))).toContain('Not reported yet');
    // Running, the read on its way: Reading; Claude Code did not answer it: why, and Try again.
    const running = session();
    sessions.usage.viewing.add('s1');
    try {
      expect(words(show(UsagePage, { session: running, onopen, onback }))).toMatch(
        /Usage Reading Where it goes Reading/u,
      );
    } finally {
      sessions.usage.viewing.delete('s1');
    }
    sessions.usage.viewErrors.set('s1', { kind: 'refused', code: 'controlRequestRefused', message: 'no' });
    try {
      const text = words(show(UsagePage, { session: running, onopen, onback }));
      expect(text).toMatch(/Where it goes Claude Code did not answer Try again/u);
      expect(text).not.toContain('Reading');
    } finally {
      sessions.usage.viewErrors.delete('s1');
    }
  });
});

describe('Log (2.6)', () => {
  it('draws the lines, the filter and Copy; an empty log says so', () => {
    const empty = words(show(LogPage, { session: session(), scroller: null, onback }));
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
    const html = show(LogPage, { session: s, scroller: null, onback });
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
