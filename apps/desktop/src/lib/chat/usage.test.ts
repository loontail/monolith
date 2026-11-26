// W3-05: context, usage and effective settings. How much context is left (one function for the
// chat and the Context panel); the effort cap; plan limits are the account's (a chat's limit
// events make no item of it, "Check" is Settings'); no cost in a turn's footer; the `/context`
// and `/usage` answers as tables. The Context panel's own: context/*.test.ts.

import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import TurnFooter from '$lib/components/chat/rows/TurnFooter.svelte';
import AssistantText from '$lib/components/chat/rows/AssistantText.svelte';
import UsageAnswer from '$lib/components/usage/UsageAnswer.svelte';
import { chatEvent, type ChatEvent } from './events';
import { ChatTimeline, TextItem, TurnItem } from './timeline.svelte';
import { CONTEXT_LEFT, contextLeft, effortGap } from './usage';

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

  it('shows tokens in, out and thinking, and no cost', () => {
    const html = render(TurnFooter, { props: { item: item() } }).body;
    expect(html).toContain('140 in · 300 out');
    expect(html).toContain('120 thinking');
    expect(html).not.toContain('$0.31');
    expect(html).not.toContain('data-turn-cost');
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
