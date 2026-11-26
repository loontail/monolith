// DEV ONLY. Context and plan usage (W3-05): an open Context panel's reads (D1) answer with the
// context breakdown and the applied effort, once per finished turn of the chat, as the
// runtime bounds them; "Check plan usage" answers with the plan windows; each account's
// stored windows. Nothing here is real data; paths use placeholders.

import { kindName, obj } from '$lib/chat/events/read';
import type { Value } from '$lib/ipc/client';
import type { PlanWindow } from '$lib/runtime/types';
import { refBreakdown } from './context';
import { ok, wait, type MockArea } from './registry';
import { p, Script } from './script';
import type { MockSession, MockWorld } from './world';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The breakdown `get_context_usage {detail:"summary"}` reports for `messages` tokens. */
function breakdown(messages: number): Record<string, Value> {
  const fixed: [string, string, number][] = [
    ['system_prompt', 'System prompt', 3_100],
    ['system_tools', 'System tools', 11_800],
    ['mcp_tools', 'MCP tools', 1_240],
    ['memory_files', 'Memory files', 2_310],
    ['skills', 'Skills', 860],
    ['custom_agents', 'Custom agents', 420],
  ];
  const window = 200_000;
  const buffer = 33_000;
  const used = fixed.reduce((n, [, , t]) => n + t, 0) + messages;
  return {
    model: 'claude-opus-5-5',
    totalTokens: used,
    maxTokens: window,
    percentage: Math.round((used / window) * 100),
    autoCompactThreshold: window - buffer,
    autoCompactEnabled: true,
    categories: [
      ...fixed.map(([id, name, tokens]) => ({ id, name, tokens, kind: 'used' })),
      { id: 'messages', name: 'Messages', tokens: messages, kind: 'used' },
      { id: 'mcp_tools_deferred', name: 'MCP tools (deferred)', tokens: 2_900, kind: 'deferred' },
      { id: 'autocompact_buffer', name: 'Autocompact buffer', tokens: buffer, kind: 'buffer' },
      { id: 'free_space', name: 'Free space', tokens: Math.max(0, window - used - buffer), kind: 'free' },
    ],
    memoryFiles: [
      { path: p('CLAUDE.md'), type: 'Project', tokens: 1_480 },
      { path: p('apps/desktop/CLAUDE.md'), type: 'Project', tokens: 610 },
      { path: 'C:\\Users\\<user>\\.claude\\CLAUDE.md', type: 'User', tokens: 220 },
    ],
    mcpTools: [
      { name: 'mcp__issue-tracker__search_issues', serverName: 'issue-tracker', tokens: 520, loaded: true },
      { name: 'mcp__issue-tracker__create_issue', serverName: 'issue-tracker', tokens: 410, loaded: true },
      { name: 'mcp__issue-tracker__comment', serverName: 'issue-tracker', tokens: 310, loaded: false },
    ],
    mcpInstructions: [{ serverName: 'issue-tracker', tokens: 90 }],
    agents: [
      { agentType: 'reviewer', source: 'projectSettings', tokens: 260 },
      { agentType: 'explorer', source: 'plugin', tokens: 160 },
    ],
    skills: {
      total: 5,
      included: 4,
      tokens: 860,
      items: [
        { name: 'release-notes', source: 'projectSettings', pluginName: null, tokens: 340 },
        { name: 'triage', source: 'plugin', pluginName: 'issue-kit', tokens: 260 },
        { name: 'pr-summary', source: 'userSettings', pluginName: null, tokens: 160 },
        { name: 'changelog', source: 'plugin', pluginName: 'ship', tokens: 100 },
      ],
    },
  };
}

/** The chat's context tokens now: its latest `usageUpdated` or turn. */
function contextOf(s: MockSession): number {
  for (let i = s.events.length - 1; i >= 0; i--) {
    const tokens = obj(s.events[i]?.payload)?.contextTokens;
    if (typeof tokens === 'number') return tokens;
  }
  return 1_200;
}

const turnsOf = (s: MockSession) => s.events.filter((e) => kindName(e) === 'turnCompleted').length;

/** The plan windows "Check plan usage" and the stored record report. */
function windows(world: MockWorld): PlanWindow[] {
  const now = Date.now();
  if (world.flags.has('usage-none')) return [];
  if (world.flags.has('usage-past'))
    return [
      {
        window: 'five_hour',
        label: null,
        usedPercent: 78,
        resetsAt: now - 40 * 60_000,
        status: 'allowed',
        at: now - 4 * HOUR,
      },
      {
        window: 'seven_day',
        label: null,
        usedPercent: 46,
        resetsAt: now + 2 * DAY,
        status: 'allowed',
        at: now - 4 * HOUR,
      },
    ];
  return [
    {
      window: 'five_hour',
      label: null,
      usedPercent: 34,
      resetsAt: now + 2 * HOUR,
      status: null,
      at: now - 20 * 60_000,
    },
    {
      window: 'seven_day',
      label: null,
      usedPercent: 91,
      resetsAt: now + 3 * DAY,
      status: null,
      at: now - 20 * 60_000,
    },
    {
      window: 'model_scoped',
      label: 'Fable',
      usedPercent: 12,
      resetsAt: now + 3 * DAY,
      status: null,
      at: now - 20 * 60_000,
    },
  ];
}

/** Per chat, the finished turns at the last view read (the runtime's bound, D1). */
const lastRead = new Map<string, number>();
/** Chats whose last breakdown read was refused: Try again may read it once more. */
const refused = new Set<string>();

export const usage: MockArea = {
  flags: {
    'usage-high': "m1's context is at 92% of its window (Used turns amber)",
    'usage-refuse': 'Claude Code answers the Context panel’s read of the context with an error',
    'usage-capped': 'm1 picked Max and its CLI applies High ("capped at")',
    'usage-past': 'the plan windows were reported before a reset (the five-hour one greys out)',
    'usage-none': 'no plan windows were reported ("Plan usage: run /usage")',
    'usage-report': 'm1 ends with typed /context and /usage answers (tables)',
    'usage-read': "m1's history holds a context breakdown an earlier read of the Context panel",
  },
  seed: (world) => {
    const f = world.flags;
    const m1chat = world.chats.find((c) => c.id === 'm1');
    if (!m1chat) return;
    const m1 = world.session(m1chat);
    if (f.has('usage-none') || f.has('usage-past'))
      m1.events = m1.events.filter((e) => kindName(e) !== 'rateLimitUpdated');
    const s = new Script('m1-usage');
    if (f.has('usage-high')) {
      s.add('usageUpdated', { contextTokens: 184_300, model: 'claude-opus-5-5' }, 10);
    }
    if (f.has('usage-capped')) {
      m1.options = { ...m1.options, effort: 'max' };
      s.add('settingsReported', { effort: 'high', ultracode: false }, 10);
    }
    if (f.has('usage-past')) {
      // Reported four hours ago; the five-hour window has reset since.
      for (const w of windows(world))
        s.add(
          'rateLimitUpdated',
          {
            status: w.status,
            resetsAt: w.resetsAt,
            utilization: (w.usedPercent ?? 0) / 100,
            rateLimitType: w.window,
          },
          10,
        );
    }
    if (f.has('usage-read')) s.add('contextUsageReported', breakdown(contextOf(m1) - 20_000), 10);
    if (f.has('usage-report')) {
      const context = breakdown(contextOf(m1) - 20_000);
      s.user('/context');
      s.add(
        'agentText',
        {
          messageId: 'm1-usage-ctx',
          blockIndex: 0,
          text: '## Context Usage\n\n| Category | Tokens |',
          contextReport: { ...context, autoCompactThreshold: null },
        },
        300,
        { itemId: 'm1-usage-ctx:0' },
      );
      s.add('turnCompleted', { durationMs: 40, usage: {}, contextTokens: contextOf(m1) }, 30);
      s.user('/usage');
      const now = Date.now();
      s.add(
        'agentText',
        {
          messageId: 'm1-usage-use',
          blockIndex: 0,
          text: 'Current session: 34% used',
          usageReport: {
            session: {
              costUsd: 1.42,
              durationMs: 1_840_000,
              apiDurationMs: 910_000,
              linesAdded: 214,
              linesRemoved: 61,
            },
            limits: [
              {
                kind: 'session',
                group: 'session',
                percent: 34,
                resetsAt: now + 2 * HOUR,
                severity: 'normal',
                active: true,
              },
              {
                kind: 'weekly_all',
                group: 'weekly',
                percent: 91,
                resetsAt: now + 3 * DAY,
                severity: 'warning',
                active: false,
              },
              {
                kind: 'weekly_scoped',
                group: 'weekly',
                percent: 12,
                resetsAt: null,
                scope: 'Fable',
                severity: 'normal',
                active: false,
              },
            ],
          },
        },
        300,
        { itemId: 'm1-usage-use:0' },
      );
      s.add('turnCompleted', { durationMs: 40, usage: {}, contextTokens: contextOf(m1) }, 30);
    }
    if (s.events.length > 0) m1.record(s);
  },
  runtime: (world) => ({
    usage: {
      // D1: one breakdown and one settings read on open and per finished turn, as the
      // runtime bounds them; nothing while the chat does not run.
      view: async (sessionId, again) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running) return ok({ asked: [], failed: [] });
        const turns = turnsOf(s);
        if (lastRead.get(sessionId) === turns && !(again && refused.has(sessionId)))
          return ok({ asked: [], failed: [] });
        lastRead.set(sessionId, turns);
        await wait(180);
        // `usage-refuse`: Claude Code answers the breakdown with an error, every time.
        if (world.flags.has('usage-refuse')) {
          refused.add(sessionId);
          return ok({
            asked: ['get_context_usage'],
            failed: [
              {
                subtype: 'get_context_usage',
                error: { kind: 'refused', code: 'controlRequestRefused', message: 'not available' },
              },
            ],
          });
        }
        refused.delete(sessionId);
        s.emit(
          'contextUsageReported',
          world.flags.has('ref') ? refBreakdown() : breakdown(Math.max(1_200, contextOf(s) - 20_000)),
        );
        const capped = world.flags.has('usage-capped') && s.chat.id === 'm1';
        s.emit('settingsReported', {
          effort: capped ? 'high' : (s.options.effort ?? 'medium'),
          ultracode: false,
          sources: ['account', 'project', 'local'],
        });
        return ok({ asked: ['get_context_usage', 'get_settings'], failed: [] });
      },
      checkPlan: async (sessionId) => {
        const s = world.sessions.get(sessionId);
        await wait(600);
        const fresh = windows(world).map((w) => ({ ...w, at: Date.now() }));
        s?.emit('planUsageReported', {
          available: true,
          windows: fresh.map((w) => ({
            window: w.window,
            label: w.label,
            utilization: w.usedPercent,
            resetsAt: w.resetsAt,
          })),
        });
        return ok(fresh);
      },
      limits: async (profileId) =>
        ok(
          world.limits.get(profileId) ??
            (world.flags.has('usage-past') || world.flags.has('usage-none') ? [] : windows(world)),
        ),
    },
  }),
};
