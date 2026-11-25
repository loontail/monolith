// W3-05: context, usage and effective settings. How much context is left (one function for the
// chat and the Context panel); the effort cap; plan windows per account, greyed after a reset;
// the parsers of the new events; the cost estimate hidden by default; the `/context` and
// `/usage` answers as tables; C5 (limits inform). The Context panel's own: context/*.test.ts.

import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import TurnFooter from '$lib/components/chat/rows/TurnFooter.svelte';
import AssistantText from '$lib/components/chat/rows/AssistantText.svelte';
import UsageAnswer from '$lib/components/usage/UsageAnswer.svelte';
import { settings } from '$lib/stores';
import { chatEvent, type ChatEvent, type RateLimit } from './events';
import { ChatTimeline, TextItem, TurnItem } from './timeline.svelte';
import {
  CONTEXT_LEFT,
  contextLeft,
  effortGap,
  isPast,
  mergeWindows,
  sortWindows,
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
});

describe('context left (CH 2.12, the Usage bar)', () => {
  it('is 20 % or less of the auto-compact threshold left, else of the window', () => {
    expect(CONTEXT_LEFT).toBe(0.2);
    expect(contextLeft(42_000, 200_000, 167_000)).toBe(false);
    expect(contextLeft(133_600, 200_000, 167_000)).toBe(true);
    expect(contextLeft(133_599, 200_000, 167_000)).toBe(false);
    expect(contextLeft(160_000, 200_000, null)).toBe(true);
    expect(contextLeft(159_000, 200_000, null)).toBe(false);
    expect(contextLeft(10, null, null)).toBe(false);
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
