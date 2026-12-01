// DEV ONLY. Context usage and the accounts' plan limits: an open Context panel's
// reads answer with the context breakdown and the applied effort, once per finished turn of the
// chat, as the runtime bounds them; "Check" answers with fresh plan windows. Nothing here is real
// data; paths use placeholders.

import { kindName, obj } from '$lib/chat/events/read';
import type { Value } from '$lib/ipc/client';
import type { AccountLimits, PlanWindow, ProfileId } from '$lib/runtime/types';
import { messageBreakdown, refBreakdown } from './context';
import { fail, ok, wait, type MockArea } from './registry';
import { p, Script } from './script';
import type { MockSession, MockWorld } from './world';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The breakdown `get_context_usage {detail:"summary"}` reports for `messages` tokens of a `window`. */
function breakdown(messages: number, window = 200_000): Record<string, Value> {
  const fixed: [string, string, number][] = [
    ['system_prompt', 'System prompt', 3_100],
    ['system_tools', 'System tools', 11_800],
    ['mcp_tools', 'MCP tools', 1_240],
    ['memory_files', 'Memory files', 2_310],
    ['skills', 'Skills', 860],
    ['custom_agents', 'Custom agents', 420],
  ];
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
        {
          name: 'release-notes',
          source: 'projectSettings',
          pluginName: null,
          path: p('.claude/skills/release-notes/SKILL.md'),
          tokens: 340,
        },
        { name: 'triage', source: 'plugin', pluginName: 'issue-kit', tokens: 260 },
        { name: 'pr-summary', source: 'userSettings', pluginName: null, tokens: 160 },
        { name: 'changelog', source: 'plugin', pluginName: 'ship', tokens: 100 },
      ],
    },
    messageBreakdown: messageBreakdown(messages),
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

const planWindow = (window: string, label: string | null, used: number, resetsAt: number, at: number) =>
  ({ window, label, usedPercent: used, resetsAt, status: 'allowed', at }) satisfies PlanWindow;

/** What an account without a record of its own has. */
function windows(now: number): PlanWindow[] {
  const at = now - 20 * 60_000;
  return [
    planWindow('five_hour', null, 34, now + 2 * HOUR, at),
    planWindow('seven_day', null, 91, now + 3 * DAY, at),
    planWindow('model_scoped', 'Fable', 12, now + 3 * DAY, at),
  ];
}

/**
 * What the recorded 2.1.331 stream reports (`acc-real`): the Week window alone, `utilization` 0.1
 * of a `rate_limit_event` while allowed, which the core keeps as 10 %.
 */
function weekOnly(now: number, at: number): PlanWindow[] {
  return [planWindow('seven_day', null, 10, now + 4 * DAY, at)];
}

/**
 * The stream's third window in 2.1.331's schema (`acc-limits-model`): `seven_day_overage_included`,
 * the weekly bucket of the models extra usage covers (the CLI's Fable limit). A `rate_limit_event`
 * names it by its id in `unifiedWindows`, with no label; it resets with the week.
 */
function modelWeek(own: PlanWindow[], now: number): PlanWindow {
  const week = own.find((w) => w.window === 'seven_day');
  return planWindow('seven_day_overage_included', null, 12, week?.resetsAt ?? now + 3 * DAY, week?.at ?? now);
}

/** An account's record, as the flags want it. */
function record(world: MockWorld, id: ProfileId): AccountLimits | null {
  const f = world.flags;
  if (f.has('acc-limits-none')) return null;
  const now = Date.now();
  if (f.has('acc-real')) return { usingExtra: false, windows: weekOnly(now, now - 20 * 60_000) };
  const own = world.limits.get(id) ?? windows(now);
  if (f.has('acc-limits-model')) return { usingExtra: false, windows: [...own, modelWeek(own, now)] };
  if (f.has('acc-limits-old'))
    return {
      usingExtra: false,
      windows: own.map((w, i) => ({
        ...w,
        at: now - 30 * HOUR,
        // The shorter window has reset since.
        resetsAt: i === 0 ? now - 26 * HOUR : w.resetsAt,
      })),
    };
  if (f.has('acc-limits-all'))
    return {
      usingExtra: true,
      windows: [
        { ...planWindow('overage', null, 41, now + 9 * DAY, now), status: null },
        planWindow('seven_day_opus', null, 84, now + 3 * DAY, now),
        { ...planWindow('five_hour', null, 100, now + 2 * HOUR, now), status: 'rejected' },
        { ...planWindow('seven_day', null, 0, now + 3 * DAY, now), usedPercent: null },
        planWindow('seven_day_oauth_apps', null, 3, now + 3 * DAY, now),
      ],
    };
  return { usingExtra: false, windows: own };
}

/** Per chat, the finished turns at the last view read (the runtime's bound). */
const lastRead = new Map<string, number>();
/** Chats whose last breakdown read was refused: Try again may read it once more. */
const refused = new Set<string>();

export const usage: MockArea = {
  flags: {
    'usage-high': "m1's context is at 92% of its window (Used turns amber)",
    'usage-near': "m1's context is 12k short of where it compacts (the Context panel's home turns amber)",
    'usage-million': "m1's window is 1M, more than half of it used: it compacts near the bar's end",
    'usage-refuse': 'Claude Code answers the Context panel’s read of the context with an error',
    'usage-capped': 'm1 picked Max and its CLI applies High ("capped at")',
    'acc-limits-none': 'no plan windows were reported',
    'acc-limits-old': 'the plan windows are a day old, and one has reset since',
    'acc-limits-all': 'every kind of plan window, with extra usage in use',
    'acc-limits-model': 'each account also reports the stream’s Fable week (seven_day_overage_included)',
    'acc-limits-loading': 'the plan windows are never read',
    'acc-limits-failed': 'the plan windows cannot be read or checked',
    'acc-limits-unreported': 'Claude Code reports no plan windows when they are checked',
    'acc-limits-checking': '"Check" never ends',
    'usage-report': 'm1 ends with typed /context and /usage answers (tables)',
    'usage-read': "m1's history holds a context breakdown an earlier read of the Context panel",
  },
  seed: (world) => {
    const f = world.flags;
    const m1chat = world.chats.find((c) => c.id === 'm1');
    if (!m1chat) return;
    const m1 = world.session(m1chat);
    const s = new Script('m1-usage');
    if (f.has('usage-high')) {
      s.add('usageUpdated', { contextTokens: 184_300, model: 'claude-opus-5-5' }, 10);
    }
    // The panel's read reports about what the turn counted: 155k, 12k before 167k.
    if (f.has('usage-near')) s.add('usageUpdated', { contextTokens: 155_300, model: 'claude-opus-5-5' }, 10);
    if (f.has('usage-million'))
      s.add('usageUpdated', { contextTokens: 556_900, model: 'claude-opus-5-5' }, 10);
    if (f.has('usage-capped')) {
      m1.options = { ...m1.options, effort: 'max' };
      s.add('settingsReported', { effort: 'high', ultracode: false }, 10);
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
  runtime: (world) => {
    /** What "Check" answered, over the flags. */
    const checked = new Map<ProfileId, AccountLimits>();
    const handlers = new Set<(id: ProfileId) => void>();
    const failed = () => fail('storage', 'the database is locked', 'storage');
    return {
      usage: {
        // One breakdown and one settings read on open and per finished turn, as the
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
          const window = world.flags.has('usage-million') && s.chat.id === 'm1' ? 1_000_000 : undefined;
          s.emit(
            'contextUsageReported',
            world.flags.has('ref')
              ? refBreakdown()
              : breakdown(Math.max(1_200, contextOf(s) - 20_000), window),
          );
          const capped = world.flags.has('usage-capped') && s.chat.id === 'm1';
          s.emit('settingsReported', {
            effort: capped ? 'high' : (s.options.effort ?? 'medium'),
            ultracode: false,
            sources: ['account', 'project', 'local'],
          });
          return ok({ asked: ['get_context_usage', 'get_settings'], failed: [] });
        },
        limits: async () => {
          if (world.flags.has('acc-limits-loading')) await new Promise(() => {});
          if (world.flags.has('acc-limits-failed')) return failed();
          const all: Partial<Record<ProfileId, AccountLimits>> = {};
          for (const { profile } of world.views) {
            const of = checked.get(profile.id) ?? record(world, profile.id);
            if (of) all[profile.id] = of;
          }
          return ok(all);
        },
        refresh: async () => ok(null),
        check: async (profileId) => {
          if (world.flags.has('acc-limits-checking')) await new Promise(() => {});
          await wait(600);
          if (world.flags.has('acc-limits-failed')) return failed();
          if (world.flags.has('acc-limits-unreported'))
            return fail('usageUnavailable', 'Claude Code reports no limits for this account');
          const now = Date.now();
          const all = world.flags.has('acc-real') ? weekOnly(now, now) : windows(now);
          const fresh = { usingExtra: false, windows: all.map((w) => ({ ...w, at: now })) };
          checked.set(profileId, fresh);
          handlers.forEach((handler) => handler(profileId));
          return ok(fresh);
        },
        onChanged: (handler) => {
          handlers.add(handler);
          return () => handlers.delete(handler);
        },
      },
    };
  },
};
