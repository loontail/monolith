// The Context panel's Log on event fixtures: one line per thing that
// happened, with their words, kinds and tones; never what a tool, a hook or a server
// printed; capped at 2,000 lines; the same for a reopened chat as for the live one.

import { describe, expect, it } from 'vitest';
import { chatEvent, type ChatEvent } from '$lib/chat/events';
import { i18n } from '$lib/i18n/index.svelte';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { ContextStore, SessionContext } from '$lib/stores/context.svelte';
import type { SessionsContext } from '$lib/stores/sessionParts';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import { asLine, isProblem, LOG_CAP, LogProjector } from './log';
import type { HookNamer } from './model';

/** The value, or the test fails here. */
const must = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) throw new Error('missing');
  return value;
};

const t = i18n.t;
let seq = 0;
function ev(kind: string, payload: Record<string, Value> = {}, transient = false): SessionEvent {
  seq += 1;
  return {
    seq: transient ? 0 : seq,
    ts: 1_000 * seq,
    sessionId: 's1',
    turnId: null,
    itemId: null,
    kind: { type: 'other', value: kind } as SessionEvent['kind'],
    payload,
    source: 'stream',
    raw: null,
  };
}
const parse = (e: SessionEvent): ChatEvent => {
  const c = chatEvent(e);
  if (!c) throw new Error(`not a chat event: ${JSON.stringify(e.kind)}`);
  return c;
};
const plain: HookNamer = (run) => run.name.split(':')[1] ?? run.name;

/** The fixture: a launch, its reads, a turn with calls and hooks, and what can go wrong. */
const FIXTURE = (): SessionEvent[] => [
  ev('processStarted', { cliVersion: '2.1.330', resumed: false, cwd: 'C:\\src\\atlas', addDirs: [] }),
  ev('vendorSessionStarted', {
    vendorSessionId: 'v1',
    loadedPlugins: [{ name: 'ui-kit', source: 'ui-kit@market' }],
    pluginErrors: [{ plugin: 'ui-kit@market', message: 'design-bridge did not start\nat line 2' }],
  }),
  ev('contextUsageReported', {
    totalTokens: 42_000,
    memoryFiles: [{ path: 'C:\\src\\atlas\\CLAUDE.md', type: 'Project', tokens: 1_800 }],
  }),
  ev('mcpStatusChanged', {
    servers: [
      { name: 'issue-tracker', status: 'pending' },
      { name: 'database', status: 'needs-auth' },
    ],
  }),
  ev('mcpStatusChanged', {
    servers: [
      {
        name: 'issue-tracker',
        status: 'connected',
        startedInMs: 300,
        tools: [{ name: 'a' }, { name: 'b' }, { name: 'c' }],
      },
      { name: 'database', status: 'needs-auth' },
      {
        name: 'plugin:ui-kit:design-bridge',
        status: 'failed',
        failure: { exitCode: 1, reason: 'port 4110 is already in use' },
        error: 'MCP error -32000: TOKEN=hunter2 port 4110 is already in use',
      },
    ],
  }),
  // Read again: no state moved, no line.
  ev('contextUsageReported', {
    memoryFiles: [{ path: 'C:\\src\\atlas\\CLAUDE.md', type: 'Project', tokens: 1_800 }],
  }),
  ev('toolCallStarted', { toolUseId: 't1', name: 'Skill', kind: 'skill', input: { skill: 'release-notes' } }),
  ev('toolCallFinished', {
    toolUseId: 't1',
    result: { text: 'Launching skill: release-notes' },
    durationMs: 20,
  }),
  ev('hookRun', {
    hookId: 'h1',
    event: 'PreToolUse',
    name: 'PreToolUse:Write',
    outcome: 'success',
    exitCode: 0,
    durationMs: 41,
  }),
  ev('toolCallStarted', {
    toolUseId: 't2',
    name: 'mcp__issue-tracker__search_issues',
    kind: 'mcp',
    input: { query: 'secret query text' },
    mcpServer: 'issue-tracker',
  }),
  ev('toolCallFinished', { toolUseId: 't2', result: { text: 'issue #212 body' }, durationMs: 400 }),
  ev('hookRun', {
    hookId: 'h2',
    event: 'PostToolUse',
    name: 'PostToolUse:Write',
    outcome: 'failed',
    exitCode: 1,
  }),
  ev('hookProblem', { hookId: 'h2', text: 'formatter not found' }, true),
  ev('hookRun', {
    hookId: 'h3',
    event: 'PreToolUse',
    name: 'PreToolUse:Bash',
    outcome: 'blocked',
    exitCode: 2,
    durationMs: 12,
  }),
  ev('hookRun', { hookId: 'h4', event: 'Stop', name: 'Stop', outcome: 'cancelled' }),
  ev('hookRun', { skipped: 40 }),
  ev('turnCompleted', { usage: {}, contextTokens: 42_000, contextWindow: 200_000 }),
  // The same point: no line.
  ev('turnCompleted', { usage: {}, contextTokens: 42_400, contextWindow: 200_000 }),
  ev('turnCompleted', { usage: {}, contextTokens: 182_000, contextWindow: 200_000 }),
  ev('compactionFinished', { preTokens: 167_000 }),
  ev('compactionFinished', { failed: true, error: 'the summary was too long' }),
  ev('turnFailed', { subtype: 'error_during_execution', message: 'API Error: 529 overloaded\nretry later' }),
  ev('turnFailed', { subtype: 'interrupted', message: '', interrupted: true }),
  ev('modelRefusal', { fallback: true, fallbackModel: 'claude-sonnet-5-5', message: 'declined' }),
  ev('permissionDenied', { toolName: 'Bash', reasonType: 'rule', reason: 'Bash(rm *)' }),
  ev('permissionDenied', { toolName: 'Write', reasonType: 'hook', reason: 'check-path.ps1' }),
  ev('apiRetry', { attempt: 2, maxRetries: 10, retryDelayMs: 4_000 }),
  ev('warning', { code: 'settingsInvalid', message: 'settings.json is not valid JSON' }),
  ev('notification', { message: 'Auto mode is on', level: 'info' }),
  ev('modelChanged', { model: 'claude-opus-5-5', applied: 'now' }),
  ev('effortChanged', { effort: 'high', applied: 'nextStart' }),
  ev('permissionModeChanged', { permissionMode: 'default', applied: 'now', requested: true }),
  ev('extensionChoicesChanged', {
    kind: 'server',
    name: 'issue-tracker',
    off: true,
    pending: true,
    choices: {},
  }),
  ev('notification', {
    message: 'This chat was stopped to make room',
    level: 'notice',
    source: 'monolith',
    code: 'chatEvicted',
  }),
  // Restarts: why the process ends is said here, the conversation says approvals are asked again.
  ev('notification', {
    message: 'Claude Code restarts with the changed tools.',
    level: 'notice',
    source: 'monolith',
    code: 'toolsRestart',
  }),
  ev('notification', {
    message: 'Restarting this chat: Bypass permissions was turned on.',
    level: 'notice',
    source: 'monolith',
    code: 'bypassRestart',
  }),
  ev('processExited', { exitCode: 3 }),
  ev('processStarted', { cliVersion: '2.1.330', resumed: true }),
  // Read in the new process: a line again.
  ev('contextUsageReported', {
    memoryFiles: [{ path: 'C:\\src\\atlas\\CLAUDE.md', type: 'Project', tokens: 1_800 }],
  }),
  ev('processExited', { exitCode: 0, idleExit: true }),
  ev('processExited', { exitCode: 0, stopRequested: true }),
];

const lines = (p: LogProjector) => p.items.map((i) => [i.kind, i.text(t, plain), i.tone]);

describe('the Log (2.6)', () => {
  it('writes each event of the table with its kind, words and tone', () => {
    const p = new LogProjector();
    for (const e of FIXTURE()) p.push(parse(e));
    expect(lines(p)).toEqual([
      ['session', 'Started, Claude Code 2.1.330', 'fg'],
      ['plugin', 'ui-kit failed, design-bridge did not start', 'error'],
      ['file', 'Read CLAUDE.md, 1.8k tokens', 'fg'],
      ['mcp', 'database needs sign-in', 'attention'],
      ['mcp', 'issue-tracker connected, 3 tools, 0.3 s', 'fg'],
      ['mcp', 'design-bridge failed, port 4110 is already in use', 'error'],
      ['skill', 'release-notes loaded', 'fg'],
      ['hook', 'PreToolUse Write, exit 0, 41 ms', 'fg'],
      ['mcp', 'issue-tracker search_issues, 0.4 s', 'fg'],
      ['hook', 'PostToolUse Write, exit 1', 'error'],
      ['hook', 'PreToolUse Bash blocked it, exit 2', 'attention'],
      ['hook', 'Stop Stop cancelled', 'muted'],
      ['hook', '40 more runs not kept', 'muted'],
      ['context', '42k of 200k, 21%', 'fg'],
      ['context', '182k of 200k, 91%', 'attention'],
      ['context', 'Compacted, 167k before', 'fg'],
      ['context', 'Compaction failed, the summary was too long', 'error'],
      ['turn', 'Turn failed, API Error: 529 overloaded', 'error'],
      ['turn', 'Stopped by you', 'muted'],
      ['turn', 'Answered by Sonnet 5.5 instead', 'attention'],
      ['rule', 'Bash denied by a rule', 'attention'],
      ['rule', 'Write denied by a hook', 'attention'],
      ['api', 'Retry 2 of 10, waits 4.0 s', 'attention'],
      ['notice', 'settings.json is not valid JSON', 'attention'],
      ['notice', 'Auto mode is on', 'muted'],
      ['session', 'Model Opus 5.5', 'fg'],
      ['session', 'Effort High', 'fg'],
      ['session', 'Permissions Ask first', 'fg'],
      ['session', 'issue-tracker off in this chat', 'fg'],
      ['session', 'Stopped to make room for another chat', 'attention'],
      ['session', 'Restarting with the changed tools', 'fg'],
      ['session', 'Restarting with the new Bypass permissions choice', 'fg'],
      ['session', 'Ended, exit code 3', 'error'],
      ['session', 'Resumed, Claude Code 2.1.330', 'fg'],
      ['file', 'Read CLAUDE.md, 1.8k tokens', 'fg'],
      ['session', 'Ended after being idle', 'fg'],
      ['session', 'Stopped', 'fg'],
    ]);
  });

  it('never keeps what a tool, a hook or a server printed, nor a value', () => {
    const p = new LogProjector();
    for (const e of FIXTURE()) p.push(parse(e));
    const all = JSON.stringify(lines(p));
    for (const secret of [
      'secret query text',
      'issue #212 body',
      'formatter not found',
      'hunter2',
      'Launching skill',
      'line 2',
    ])
      expect(all).not.toContain(secret);
  });

  it('a hook line names the hook the files say, when they are read', () => {
    const p = new LogProjector();
    p.push(
      parse(
        ev('hookRun', {
          hookId: 'h1',
          event: 'PreToolUse',
          name: 'PreToolUse:Write',
          outcome: 'success',
          exitCode: 0,
          durationMs: 41,
        }),
      ),
    );
    const item = must(p.items[0]);
    expect(item.hook).toEqual({ id: 'h1', event: 'PreToolUse', name: 'PreToolUse:Write' });
    expect(item.text(t, () => 'check-path.ps1')).toBe('PreToolUse check-path.ps1, exit 0, 41 ms');
  });

  it('Problems keeps the attention and error lines; Copy writes time, kind and text', () => {
    expect(isProblem({ tone: 'attention' })).toBe(true);
    expect(isProblem({ tone: 'error' })).toBe(true);
    expect(isProblem({ tone: 'muted' })).toBe(false);
    expect(isProblem({ tone: 'fg' })).toBe(false);
    expect(asLine('19:40:04', 'mcp', 'design-bridge failed, port 4110 is in use')).toBe(
      '19:40:04 mcp design-bridge failed, port 4110 is in use',
    );
  });

  it('keeps 2,000 lines, then says older ones are not kept', () => {
    const p = new LogProjector();
    for (let i = 0; i < LOG_CAP + 150; i++)
      p.push(
        parse(
          ev('hookRun', {
            hookId: `h${i}`,
            event: 'PreToolUse',
            name: 'PreToolUse:Read',
            outcome: 'success',
            exitCode: 0,
          }),
        ),
      );
    expect(LOG_CAP).toBe(2000);
    expect(p.items).toHaveLength(2000);
    expect(p.dropped).toBe(true);
    expect(p.items[0]?.hook?.id).toBe('h150');
  });

  it('a reopened chat shows the log the live one showed; only the live "Why" differs', () => {
    const store = new ContextStore({} as SessionsContext);
    const live = {
      id: 's1',
      running: true,
      parts: { context: new SessionContext() },
    } as unknown as LiveSession;
    const reopened = {
      id: 's1',
      running: false,
      parts: { context: new SessionContext() },
    } as unknown as LiveSession;
    const events = FIXTURE();
    for (const e of events) store.onEvent(live, parse(e));
    // A reopened chat replays what was stored: transient frames are not.
    for (const e of events.filter((x) => x.seq !== 0)) store.onEvent(reopened, parse(e));
    const text = (s: LiveSession) => s.parts.context.log.map((i) => [i.kind, i.text(t, plain), i.tone]);
    expect(text(reopened)).toEqual(text(live));
    expect(reopened.parts.context.hookRuns).toEqual(live.parts.context.hookRuns);
    // The reason of the failed hook was live only, and the new process cleared it.
    expect(live.parts.context.hookProblems.size).toBe(0);
    expect(reopened.parts.context.hookProblems.size).toBe(0);
  });
});
