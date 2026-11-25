// W3-05: context, usage and effective settings in the UI. The ring's figure comes from the
// turns (no request); an open Usage view asks on open and at most once per finished turn
// (D1, ADR 0009) and nothing else asks; the effort cap; plan windows per account, greyed
// after a reset; the parsers of the new events; the cost estimate hidden by default; the
// `/context` and `/usage` answers as tables; C5 (limits inform).

import { render } from 'svelte/server';
import { en } from '$lib/i18n/en';
import { describe, expect, it, vi } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import TurnFooter from '$lib/components/chat/rows/TurnFooter.svelte';
import AssistantText from '$lib/components/chat/rows/AssistantText.svelte';
import UsageTab from '$lib/components/chat/panel/UsageTab.svelte';
import UsageAnswer from '$lib/components/usage/UsageAnswer.svelte';
import ContextRing from '$lib/components/usage/ContextRing.svelte';
import { sessions, settings } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chatEvent, contextReportOf, type ChatEvent, type RateLimit } from './events';
import { ChatTimeline, TextItem, TurnItem } from './timeline.svelte';
import {
  contextFill,
  CONTEXT_WARN,
  effortGap,
  isPast,
  mergeWindows,
  sortWindows,
  UsageReads,
  windowLabel,
} from './usage';
import { i18n } from '$lib/i18n/index.svelte';

let seq = 0;
function ev(kind: string, payload: Record<string, Value> = {}, ts?: number): SessionEvent {
  seq += 1;
  const variants = ['usageUpdated', 'rateLimitUpdated', 'contextUsageReported', 'turnCompleted', 'agentText'];
  return {
    seq,
    ts: ts ?? seq * 1000,
    sessionId: 's1',
    turnId: null,
    itemId: kind === 'agentText' ? `m${seq}:0` : null,
    kind: variants.includes(kind) ? ({ type: kind } as SessionEvent['kind']) : { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
  };
}
const parse = (e: SessionEvent): ChatEvent => chatEvent(e) as ChatEvent;
const turn = (contextTokens: number, contextWindow: number | null = 200_000) =>
  ev('turnCompleted', {
    durationMs: 900,
    numTurns: 1,
    usage: { input: 100, output: 300, cacheRead: 40, cacheWrite: 0, thinking: 120 },
    contextTokens,
    ...(contextWindow === null ? {} : { contextWindow }),
    costUsd: 0.31,
  });

const BREAKDOWN = {
  model: 'claude-opus-5-5',
  totalTokens: 42_000,
  maxTokens: 200_000,
  percentage: 21,
  autoCompactThreshold: 167_000,
  autoCompactEnabled: true,
  categories: [
    { id: 'messages', name: 'Messages', tokens: 30_000, kind: 'used' },
    { id: 'free_space', name: 'Free space', tokens: 125_000, kind: 'free' },
  ],
  memoryFiles: [{ path: 'C:\\src\\app\\CLAUDE.md', type: 'Project', tokens: 812 }],
  mcpTools: [{ name: 'mcp__issues__search', serverName: 'issues', tokens: 410, loaded: true }],
  agents: [{ agentType: 'reviewer', source: 'projectSettings', tokens: 120 }],
  skills: { total: 4, included: 3, tokens: 600, items: [{ name: 'release', source: 'plugin', tokens: 200 }] },
};

describe('the context ring (no request)', () => {
  it('fills from the last turn against the main model window, amber at 90%', () => {
    const t = new ChatTimeline((run) => run());
    t.apply([parse(ev('usageUpdated', { contextTokens: 41_200, model: 'm' })), parse(turn(42_000))]);
    const fill = contextFill(t.usage, null);
    expect(fill).toMatchObject({ tokens: 42_000, window: 200_000, warn: false, autoCompactAt: null });
    expect(fill?.share).toBeCloseTo(0.21);
    // A later response's usage moves it; at 90% it warns.
    t.apply([parse(ev('usageUpdated', { contextTokens: 180_000, model: 'm' }))]);
    expect(contextFill(t.usage, null)).toMatchObject({ tokens: 180_000, warn: true });
    expect(CONTEXT_WARN).toBe(0.9);
    // Before any usage there is nothing to show; without a window only the tokens.
    expect(contextFill(new ChatTimeline().usage, null)).toBeNull();
    const plain = new ChatTimeline((run) => run());
    plain.apply([parse(turn(5_000, null))]);
    expect(contextFill(plain.usage, null)).toMatchObject({ window: null, share: null, warn: false });
    // A breakdown a Usage view read gives the window and where auto-compact starts.
    const report = contextReportOf(BREAKDOWN);
    expect(contextFill(plain.usage, report)).toMatchObject({ window: 200_000, autoCompactAt: 167_000 });
  });

  it('renders amber at 90% with its figures in the label', () => {
    const session = new LiveSession('s1', (run) => run());
    session.timeline.apply([parse(turn(41_200))]);
    const normal = render(ContextRing, { props: { session, compact: false } }).body;
    expect(normal).toContain('aria-label="Context: 41k of 200k (21%)"');
    expect(normal).not.toContain('data-warn');
    session.timeline.apply([parse(ev('usageUpdated', { contextTokens: 184_000 }))]);
    const high = render(ContextRing, { props: { session, compact: false } }).body;
    expect(high).toContain('data-warn');
    expect(high).toContain('92%');
    // No usage yet: no ring (no empty teaser).
    const fresh = new LiveSession('s2', (run) => run());
    expect(render(ContextRing, { props: { session: fresh, compact: false } }).body).not.toContain(
      'data-context-ring',
    );
  });
});

describe('D1: when a Usage view asks (UsageReads)', () => {
  it('with only the composer on screen nothing asks across five turns', () => {
    const ask = vi.fn();
    const ring = new UsageReads(ask);
    // The ring's popover stays closed: the view is not open.
    for (let turns = 0; turns <= 5; turns++) expect(ring.update('s1', false, true, turns)).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks on open and at most once after each finished turn while open', () => {
    const ask = vi.fn();
    const tab = new UsageReads(ask);
    expect(tab.update('s1', true, true, 2)).toBe(true);
    // Re-renders, the same turn: no more.
    for (let i = 0; i < 4; i++) expect(tab.update('s1', true, true, 2)).toBe(false);
    expect(tab.update('s1', true, true, 3)).toBe(true);
    expect(tab.update('s1', true, true, 3)).toBe(false);
    // Hidden (closed tab, minimized window): nothing; open again: once.
    expect(tab.update('s1', false, true, 4)).toBe(false);
    expect(tab.update('s1', false, true, 5)).toBe(false);
    expect(tab.update('s1', true, true, 5)).toBe(true);
    expect(ask.mock.calls).toEqual([['s1'], ['s1'], ['s1']]);
  });

  it('a view opened on a stopped chat waits for the next finished turn; another chat opens anew', () => {
    const ask = vi.fn();
    const tab = new UsageReads(ask);
    expect(tab.update('s1', true, false, 4)).toBe(false);
    // The user sends: the process runs, no turn finished yet.
    expect(tab.update('s1', true, true, 4)).toBe(false);
    expect(tab.update('s1', true, true, 5)).toBe(true);
    // The panel now shows another chat: its view opens.
    expect(tab.update('s2', true, true, 9)).toBe(true);
    expect(tab.update(null, true, true, 9)).toBe(false);
    expect(ask.mock.calls).toEqual([['s1'], ['s2']]);
  });

  it('only the Usage views call it, and the ring itself does not', () => {
    const sources = import.meta.glob('../**/*.{svelte,ts}', {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    const production = Object.entries(sources).filter(
      ([f]) => !f.endsWith('.test.ts') && !f.includes('/dev/'),
    );
    const calls = (needle: string) => production.filter(([, code]) => code.includes(needle)).map(([f]) => f);
    expect(calls('usage.viewReads(')).toEqual(['../components/usage/usageReads.svelte.ts']);
    expect(calls('trackUsageReads(').sort()).toEqual([
      '../components/chat/panel/UsageTab.svelte',
      '../components/usage/ContextRing.svelte',
      '../components/usage/usageReads.svelte.ts',
    ]);
    // The ring asks only while its popover is open; the tab only while it is the shown tab.
    const ring = sources['../components/usage/ContextRing.svelte'] ?? '';
    expect(ring).toContain('trackUsageReads(() => ({ session, open }))');
    expect(ring).toContain('<Popover.Root bind:open>');
    const tab = sources['../components/chat/panel/UsageTab.svelte'] ?? '';
    expect(tab).toMatch(/open = \$derived\(layout\.panelShown === 'context' && /u);
    const panel = sources['../components/shell/panels/ContextPanel.svelte'] ?? '';
    expect(panel).toMatch(/\{#if view === 'usage'\}\s*<UsageTab /u);
    // "Check plan usage" only from its button.
    expect(calls('checkPlanUsage(').sort()).toEqual([
      '../components/chat/panel/UsageTab.svelte',
      '../stores/usage.svelte.ts',
    ]);
    expect(tab).toContain('onclick={() => void sessions.usage.checkPlanUsage(session.id)}');
  });
});

describe('effective effort', () => {
  it('reads "capped" when the CLI applies less than the pick', () => {
    expect(effortGap('max', false, { effort: 'high', ultracode: false })).toEqual({
      kind: 'capped',
      level: 'high',
    });
    expect(effortGap('low', false, { effort: 'medium', ultracode: null })).toEqual({
      kind: 'differs',
      level: 'medium',
    });
    expect(effortGap('high', false, { effort: 'high', ultracode: false })).toBeNull();
    expect(effortGap('xhigh', true, { effort: 'ultracode', ultracode: true })).toBeNull();
    expect(effortGap(null, false, { effort: 'medium', ultracode: null })).toBeNull();
    expect(effortGap('max', false, null)).toBeNull();
  });

  it('the Usage tab shows "capped at" from settingsReported (applied only)', () => {
    const session = new LiveSession('s1', (run) => run());
    session.running = true;
    session.timeline.apply([parse(turn(42_000))]);
    session.options = { ...session.options, effort: 'max' };
    session.effective = { effort: 'high', ultracode: false };
    const html = render(UsageTab, { props: { session, cwd: null } }).body;
    expect(html).toContain('capped at High');
    expect(html).toContain('data-effort-gap="capped"');
    // F9: which model's window it is (plan mode on Haiku answers with two models).
    expect(html).toContain(en['usage.contextNote']);
    expect(en['usage.ring.note']).toMatch(/its model’s window/u);
  });
});

describe('plan limits', () => {
  const w = (window: string, at: number, extra: Partial<RateLimit> = {}): RateLimit => ({
    window,
    label: null,
    usedPercent: 10,
    resetsAt: null,
    status: null,
    at,
    ...extra,
  });

  it('keep the latest report per window, grey a window after its reset, sort five-hour first', () => {
    const merged = mergeWindows(
      [w('seven_day', 10), w('five_hour', 10)],
      [w('seven_day', 20, { usedPercent: 91 })],
    );
    expect(merged.find((x) => x.window === 'seven_day')?.usedPercent).toBe(91);
    expect(mergeWindows(merged, [w('seven_day', 5, { usedPercent: 1 })])).toEqual(merged);
    const scoped = mergeWindows(merged, [w('model_scoped', 30, { label: 'Fable' })]);
    expect(sortWindows(scoped).map((x) => x.window)).toEqual(['five_hour', 'seven_day', 'model_scoped']);
    expect(isPast(w('five_hour', 1, { resetsAt: 1_000 }), 2_000)).toBe(true);
    expect(isPast(w('five_hour', 1, { resetsAt: 3_000 }), 2_000)).toBe(false);
    expect(isPast(w('five_hour', 1), 2_000)).toBe(false);
    expect(windowLabel(w('model_scoped', 1, { label: 'Fable' }), i18n.t)).toBe('Weekly, Fable');
    expect(windowLabel(w('five_hour', 1), i18n.t)).toBe('5-hour window');
    expect(windowLabel(w('something_new', 1), i18n.t)).toBe('something_new');
  });

  it('parse rate_limit_event (a fraction) and Check plan usage (0-100) into windows', () => {
    const limit = parse(
      ev('rateLimitUpdated', {
        status: 'allowed_warning',
        resetsAt: 1_800_000_000_000,
        utilization: 0.91,
        rateLimitType: 'seven_day',
      }),
    );
    expect(limit).toMatchObject({
      type: 'rateLimits',
      limits: [
        { window: 'seven_day', usedPercent: 91, resetsAt: 1_800_000_000_000, status: 'allowed_warning' },
      ],
    });
    const allowed = parse(
      ev('rateLimitUpdated', { status: 'allowed', resetsAt: 1_800_000_000, rateLimitType: 'five_hour' }),
    );
    expect(allowed).toMatchObject({ limits: [{ usedPercent: null, resetsAt: 1_800_000_000_000 }] });
    // F4: 2.1.331 reports every window, each with its use.
    const all = parse(
      ev('rateLimitUpdated', {
        status: 'allowed',
        resetsAt: 1_800_000_000_000,
        utilization: 0.1,
        rateLimitType: 'seven_day',
        windows: [
          { window: 'seven_day', utilization: 0.1, resetsAt: 1_800_000_000_000, status: 'allowed' },
          { window: 'five_hour', utilization: 0.34, resetsAt: 1_700_000_000_000, status: 'allowed' },
        ],
      }),
    );
    expect(all).toMatchObject({
      limits: [
        { window: 'seven_day', usedPercent: 10, status: 'allowed' },
        { window: 'five_hour', usedPercent: 34, resetsAt: 1_700_000_000_000 },
      ],
    });
    expect(
      parse(ev('rateLimitUpdated', { windows: [{ window: 'five_hour', utilization: 1.04 }] })),
    ).toMatchObject({
      limits: [{ window: 'five_hour', usedPercent: 104 }],
    });
    const plan = parse(
      ev('planUsageReported', {
        available: true,
        windows: [{ window: 'model_scoped', label: 'Fable', utilization: 12, resetsAt: null }],
      }),
    );
    expect(plan).toMatchObject({
      type: 'planUsage',
      limits: [{ window: 'model_scoped', label: 'Fable', usedPercent: 12 }],
    });
  });

  it('the Usage tab says "Plan usage: run /usage" without data and offers only Check plan usage', () => {
    const session = new LiveSession('s1', (run) => run());
    session.timeline.apply([parse(turn(42_000))]);
    const html = render(UsageTab, { props: { session, cwd: null } }).body;
    expect(html).toContain('Plan usage: run /usage');
    expect(html).toContain('data-check-plan-usage');
    // Not running: the button waits for a process (nothing is sent).
    expect(html).toMatch(/data-check-plan-usage[^>]*disabled|disabled[^>]*data-check-plan-usage/u);
  });

  it('the Usage tab shows the account windows as of when they were reported, greyed after a reset', () => {
    const session = new LiveSession('s9', (run) => run());
    session.timeline.apply([parse(turn(42_000))]);
    const now = Date.now();
    vi.spyOn(sessions.usage, 'of').mockReturnValue([
      w('five_hour', now - 4 * 3_600_000, { usedPercent: 78, resetsAt: now - 60_000 }),
      w('seven_day', now - 4 * 3_600_000, {
        usedPercent: 91,
        resetsAt: now + 86_400_000,
        status: 'allowed_warning',
      }),
    ]);
    const html = render(UsageTab, { props: { session, cwd: null } }).body;
    vi.restoreAllMocks();
    expect(html).toMatch(/data-limit="five_hour"[^>]*data-past/u);
    expect(html).not.toMatch(/data-limit="seven_day"[^>]*data-past/u);
    expect(html).toContain('as of');
    expect(html).toContain('reset since');
    expect(html).toContain('91%');
    expect(html).not.toMatch(/another account|switch|continue in|use account/iu);
  });
});

describe('the Usage tab breakdown', () => {
  it('lists categories, instruction files with tokens, MCP tools, skills and agents', () => {
    const session = new LiveSession('s1', (run) => run());
    session.running = true;
    session.timeline.apply([parse(turn(42_000)), parse(ev('contextUsageReported', BREAKDOWN))]);
    expect(session.timeline.contextReport?.report.memoryFiles[0]?.tokens).toBe(812);
    const html = render(UsageTab, { props: { session, cwd: null } }).body;
    for (const text of [
      'Where it goes',
      'Messages',
      'Instruction files',
      'app\\CLAUDE.md',
      '812',
      'MCP tools',
      'search',
      'issues',
      'Skills',
      '3 of 4 listed',
      'release',
      'Agents',
      'reviewer',
      'auto-compact at 167k',
    ]) {
      expect(html, text).toContain(text);
    }
  });
});

describe('turn footer', () => {
  const item = () =>
    new TurnItem(
      'turn:1',
      900,
      1,
      0.31,
      { input: 100, output: 300, cacheRead: 40, cacheWrite: 0, thinking: 120 },
      140,
      'ok',
    );

  it('shows tokens in, out and thinking; the cost is hidden by default', () => {
    expect(settings.showCostEstimate).toBe(false);
    const html = render(TurnFooter, { props: { item: item() } }).body;
    expect(html).toContain('140 in · 300 out');
    expect(html).toContain('120 thinking');
    expect(html).not.toContain('$0.31');
    expect(html).not.toContain('data-turn-cost');
  });

  it('shows the cost with its label when the setting is on', () => {
    settings.showCostEstimate = true;
    const html = render(TurnFooter, { props: { item: item() } }).body;
    settings.showCostEstimate = false;
    expect(html).toContain('$0.31 API estimate');
  });
});

describe('/context and /usage answers', () => {
  it('render as tables from their structured copy', () => {
    const t = new ChatTimeline((run) => run());
    t.apply([
      parse(
        ev('agentText', {
          messageId: 'a',
          blockIndex: 0,
          text: '| Category | Tokens |',
          contextReport: BREAKDOWN,
        }),
      ),
      parse(
        ev('agentText', {
          messageId: 'b',
          blockIndex: 0,
          text: 'Session: 34%',
          usageReport: {
            session: { costUsd: 0.5, linesAdded: 3, linesRemoved: 1 },
            limits: [
              {
                kind: 'session',
                group: 'session',
                percent: 34,
                resetsAt: 1_800_000_000_000,
                severity: 'normal',
                active: true,
              },
              {
                kind: 'weekly_scoped',
                group: 'weekly',
                percent: 91,
                resetsAt: null,
                scope: 'Fable',
                severity: 'warning',
                active: false,
              },
            ],
          },
        }),
      ),
      parse(ev('agentText', { messageId: 'c', blockIndex: 0, text: 'plain' })),
    ]);
    const texts = t.items.filter((i): i is TextItem => i instanceof TextItem);
    expect(texts.map((x) => x.report?.kind ?? null)).toEqual(['context', 'usage', null]);
    const context = render(AssistantText, { props: { item: texts[0] as TextItem } }).body;
    expect(context).toContain('data-usage-answer="context"');
    expect(context).toContain('<table');
    expect(context).toContain('Messages');
    expect(context).toContain('C:\\src\\app\\CLAUDE.md');
    const usage = render(UsageAnswer, { props: { report: texts[1]?.report as never } }).body;
    expect(usage).toContain('Weekly scoped · Fable');
    expect(usage).toContain('91%');
    expect(usage).not.toMatch(/another account|switch|continue in/iu);
    const plain = render(AssistantText, { props: { item: texts[2] as TextItem } }).body;
    expect(plain).not.toContain('data-usage-answer');
  });
});
