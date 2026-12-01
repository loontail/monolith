// Context, usage and effective settings. How much context is left (one function for the
// chat and the Context panel); the effort cap; plan limits are the account's (a chat's limit
// events make no item of it, "Check" is Settings'); no cost in a turn's footer; the `/context`
// and `/usage` answers as tables. The Context panel's own: context/*.test.ts.

import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import WorkLine from '$lib/components/chat/rows/WorkLine.svelte';
import AnswerText from '$lib/components/chat/rows/AnswerText.svelte';
import UsageAnswer from '$lib/components/usage/UsageAnswer.svelte';
import ContextMeter from '$lib/components/chat/dock/ContextMeter.svelte';
import contextMeterSource from '$lib/components/chat/dock/ContextMeter.svelte?raw';
import { contextUse, meterCard, meterTip, meterWords, usageOf, type ContextUse } from '$lib/context/usage';
import { i18n } from '$lib/i18n/index.svelte';
import { settings } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chatEvent, type ChatEvent } from './events';
import { ChatTimeline, TextItem } from './timeline.svelte';
import type { Spent } from './turns';
import { CONTEXT_LOW, contextLeft, effortGap } from './usage';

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

describe('the context breakdown', () => {
  it('keeps what the conversation’s tokens are made of, as b1 of 2.1.331 reported it', () => {
    // The adapter's projection of the recording's `get_context_usage` answer (usage_events.rs).
    const messageBreakdown = {
      toolCallTokens: 49,
      toolResultTokens: 29,
      attachmentTokens: 33_518,
      assistantMessageTokens: 354,
      userMessageTokens: 27,
      redirectedContextTokens: 0,
      unattributedTokens: 0,
      toolCallsByType: [{ name: 'Read', callTokens: 49, resultTokens: 29 }],
      attachmentsByType: [
        { name: 'prompt_snapshot', tokens: 25_442 },
        { name: 'skill_listing', tokens: 4_743 },
      ],
    };
    const event = parse(ev('contextUsageReported', { ...BREAKDOWN, messageBreakdown }));
    expect(event.type === 'contextReport' && event.report.messageBreakdown).toEqual(messageBreakdown);
    // Tolerant: a row that is no object goes, a count that is not one reads 0.
    const odd = parse(
      ev('contextUsageReported', {
        ...BREAKDOWN,
        messageBreakdown: { toolCallTokens: -4, toolCallsByType: ['x', { name: 'Bash' }] },
      }),
    );
    expect(odd.type === 'contextReport' && odd.report.messageBreakdown).toMatchObject({
      toolCallTokens: 0,
      userMessageTokens: 0,
      toolCallsByType: [{ name: 'Bash', callTokens: 0, resultTokens: 0 }],
      attachmentsByType: [],
    });
    // A typed `/context`'s copy carries none.
    const plain = parse(ev('contextUsageReported', BREAKDOWN));
    expect(plain.type === 'contextReport' && plain.report.messageBreakdown).toBeNull();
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
});

describe('what is left of the context (CH 2.12, the Usage bar)', () => {
  it('is the share left of where the CLI compacts, else of the window', () => {
    expect(CONTEXT_LOW).toBe(0.2);
    expect(contextLeft(160_000, 200_000, null)).toBeCloseTo(0.2);
    expect(contextLeft(150_000, 200_000, 167_000)).toBeCloseTo(17 / 167, 3);
    expect(contextLeft(190_000, 200_000, 167_000)).toBe(0);
    expect(contextLeft(5_000, null, null)).toBeNull();
    // The Usage bar takes the attention tone exactly when the chat shows the figure.
    const use = (contextTokens: number) =>
      contextUse({ contextTokens, contextWindow: 200_000, contextAt: 1 }, null);
    expect(use(160_000)).toMatchObject({ left: 0.2, low: true });
    expect(use(159_000)?.low).toBe(false);
  });

  it('shows in the chat once a figure came; what is left at 20 % or less, not while it compacts', () => {
    // No usage yet: nothing.
    const fresh = new LiveSession('s2', (run) => run());
    expect(render(ContextMeter, { props: { session: fresh } }).body).not.toContain('data-context-meter');
    const session = new LiveSession('s1', (run) => run());
    session.timeline.apply([parse(turn(150_000))]);
    const plain = render(ContextMeter, { props: { session } }).body;
    expect(plain).toContain('data-context-meter=""');
    expect(plain).toContain('150k / 200k');
    expect(plain).toContain('aria-label="Context: 150k / 200k"');
    // A click opens the Context panel's Usage; its tooltip says the figures (meterCard below).
    expect(plain).not.toContain('aria-haspopup');
    expect(plain).toContain('aria-pressed="false"');
    expect(plain).toContain('data-tip');
    session.timeline.apply([parse(ev('usageUpdated', { contextTokens: 176_000 }))]);
    const low = render(ContextMeter, { props: { session } }).body;
    expect(low).toContain('data-context-meter="low"');
    expect(low).toContain('class="text-attention"');
    session.timeline.compacting = true;
    const compacting = render(ContextMeter, { props: { session } }).body;
    expect(compacting).toContain('data-context-meter=""');
    expect(compacting).toContain('176k / 200k');
    // It never asks the runtime: the figure is the turns' and the reports' that came.
    expect(contextMeterSource).not.toMatch(/sessions\.usage|trackUsageReads|runtime/u);
  });

  it('goes after /clear and a compaction, until a figure of the new context comes', () => {
    const session = new LiveSession('s3', (run) => run());
    const meter = () => render(ContextMeter, { props: { session } }).body;
    session.timeline.apply([parse(turn(150_000)), parse(ev('contextUsageReported', BREAKDOWN))]);
    expect(meter()).toContain('42k / 200k');
    // `/clear`: neither the turn's figure nor the report of the old conversation stands.
    session.timeline.apply([parse(ev('vendorSessionStarted', { vendorSessionId: 'v2', source: 'reset' }))]);
    expect(meter()).not.toContain('data-context-meter');
    session.timeline.apply([parse(ev('usageUpdated', { contextTokens: 9_000 }))]);
    expect(meter()).toContain('9k / 200k');
    // A compaction that failed leaves the figure; one that finished takes it.
    session.timeline.apply([
      parse(ev('compactionStarted')),
      parse(ev('compactionFinished', { failed: true, error: 'Not enough messages' })),
    ]);
    expect(meter()).toContain('9k / 200k');
    session.timeline.apply([
      parse(ev('compactionStarted')),
      parse(ev('compactionFinished', { trigger: 'manual', preTokens: 9_000 })),
    ]);
    expect(meter()).not.toContain('data-context-meter');
    // A report after it tells the new figure.
    session.timeline.apply([parse(ev('contextUsageReported', { ...BREAKDOWN, totalTokens: 3_000 }))]);
    expect(meter()).toContain('3k / 200k');
  });

  it('says the figure, short in a narrow composer, and what is left and the tokens in its tooltip', () => {
    const t = i18n.t;
    const use = (contextTokens: number, contextWindow: number | null = 200_000): ContextUse => {
      const u = contextUse({ contextTokens, contextWindow, contextAt: 1 }, null);
      if (!u) throw new Error('no use');
      return u;
    };
    expect(meterWords(use(42_000), false, t)).toBe('42k / 200k');
    expect(meterWords(use(42_000), true, t)).toBe('21%');
    expect(meterWords(use(42_000, null), false, t)).toBe('42k');
    // Low, the figure stays (in amber); what is left leads its card.
    expect(meterWords(use(170_000), false, t)).toBe('170k / 200k');
    expect(meterWords(use(170_000), true, t)).toBe('85%');
    // A report names where the CLI compacts.
    const reported = contextUse(
      { contextTokens: null, contextWindow: null, contextAt: null },
      { report: BREAKDOWN as never, at: 1 },
    );
    if (!reported) throw new Error('no report');
    const nothing = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    expect(meterCard(reported, false, { total: 0, usage: nothing }, t)).toEqual({
      share: '21% used',
      figure: '42k of 200k',
      compacts: 'compacts at 167k',
      tokens: [],
    });
    const usage = usageOf([
      { usage: { input: 1_200, output: 3_400, cacheRead: 50_000, cacheWrite: 8_000 } },
      { usage: { input: 300, output: 600, cacheRead: 0, cacheWrite: 2_000 } },
    ]);
    // Without a report there is no point where it compacts; low, what is left leads.
    expect(meterCard(use(170_000), true, { total: 15_500, usage }, t)).toEqual({
      share: '15% context left',
      figure: '170k of 200k',
      compacts: null,
      tokens: [
        { name: 'This chat', value: '15.5k tokens' },
        { name: 'Input · output', value: '1.5k · 4k' },
        { name: 'Cache read · write', value: '50k · 10k' },
      ],
    });
    // Without a window: the figure alone, no share.
    expect(meterCard(use(42_000, null), false, { total: 0, usage: nothing }, t)).toMatchObject({
      share: null,
      figure: '42k',
    });
    // The tooltip says it a line each.
    expect(meterTip(meterCard(reported, false, { total: 0, usage: nothing }, t), t)).toBe(
      'Context · 21% used\n42k of 200k · compacts at 167k',
    );
    expect(meterTip(meterCard(use(170_000), true, { total: 15_500, usage }, t), t)).toBe(
      'Context · 15% context left\n170k of 200k\nThis chat: 15.5k tokens\nInput · output: 1.5k · 4k\nCache read · write: 50k · 10k',
    );
    expect(meterTip(meterCard(use(42_000, null), false, { total: 0, usage: nothing }, t), t)).toBe(
      'Context\n42k',
    );
  });
});

describe('plan limits are the account’s', () => {
  it('a chat’s rate limit events make no item of the chat', () => {
    for (const kind of ['rateLimitUpdated', 'planUsageReported'])
      expect(chatEvent(ev(kind, { rateLimitType: 'five_hour', windows: [] }))).toBeNull();
  });

  it('“Check” of an account’s limits runs only from its button in Settings', () => {
    const sources = import.meta.glob('../**/*.{svelte,ts}', {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    const calls = (needle: string) =>
      Object.entries(sources)
        .filter(([f, code]) => !f.endsWith('.test.ts') && !f.includes('/dev/') && code.includes(needle))
        .map(([f]) => f);
    expect(calls('limits.check(')).toEqual(['../components/accounts/LimitsCard.svelte']);
  });
});

describe('the time and tokens of a finished turn', () => {
  const none = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, thinking: 0 };
  const line = (spent: Spent) =>
    render(WorkLine, {
      props: {
        work: {
          id: 'work:u:0',
          members: [],
          open: false,
          opens: false,
          auto: false,
          spent,
          live: null,
          failed: 0,
          denied: 0,
        },
        cwd: null,
        onToggle: () => {},
      },
    }).body;

  it('stand in its line of work as one number of tokens; no cost, no breakdown, and no setting for one', () => {
    const html = line({
      durationMs: 94_200,
      usage: { ...none, output: 6_000, input: 4_000, cacheWrite: 38_000 },
    });
    expect(html).toContain('data-work-facts');
    expect(html).toContain('Worked');
    expect(html).toContain('1m 34s · 6,000 tokens');
    expect(html).not.toContain('$');
    expect(html).not.toContain('data-tip');
    expect('showCostEstimate' in settings).toBe(false);
    expect(line({ durationMs: 8_000, usage: none })).not.toContain('tokens');
  });

  // The real b1's first turn: the model wrote 246 tokens; the 14k of its cache writes are no output.
  it('say what the model wrote, as the CLI counts it', () => {
    const html = line({
      durationMs: 2_300,
      usage: { input: 4, output: 246, cacheRead: 49_009, cacheWrite: 13_942, thinking: 151 },
    });
    expect(html).toContain('2s · 246 tokens');
    expect(html).not.toContain('14k');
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
    const context = render(AnswerText, { props: { item: texts[0] as TextItem } }).body;
    expect(context).toContain('data-usage-answer="context"');
    expect(context).toContain('<table');
    expect(context).toContain('Messages');
    expect(context).toContain('C:\\src\\app\\CLAUDE.md');
    const usage = render(UsageAnswer, { props: { report: texts[1]?.report as never } }).body;
    expect(usage).toContain('Weekly scoped · Fable');
    expect(usage).toContain('91%');
    expect(usage).not.toMatch(/another account|switch|continue in/iu);
    const plain = render(AnswerText, { props: { item: texts[2] as TextItem } }).body;
    expect(plain).not.toContain('data-usage-answer');
  });
});
