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
import WorkEnd from '$lib/components/chat/rows/WorkEnd.svelte';
import AnswerText from '$lib/components/chat/rows/AnswerText.svelte';
import UsageTab from '$lib/components/chat/panel/UsageTab.svelte';
import UsageAnswer from '$lib/components/usage/UsageAnswer.svelte';
import ContextLeft from '$lib/components/chat/dock/ContextLeft.svelte';
import { settings } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chatEvent, contextReportOf, type ChatEvent } from './events';
import { ChatTimeline, TextItem } from './timeline.svelte';
import { CONTEXT_LOW, contextFill, contextLeft, CONTEXT_WARN, effortGap, UsageReads } from './usage';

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

describe('the context figure (no request; chat.md 2.12)', () => {
  it('fills from the last turn against the main model window', () => {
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

  it('is what is left of where the CLI compacts, else of the window', () => {
    expect(CONTEXT_LOW).toBe(0.2);
    const fill = (tokens: number, window: number | null, autoCompactAt: number | null = null) =>
      ({ tokens, window, share: null, warn: false, autoCompactAt }) as const;
    expect(contextLeft(fill(160_000, 200_000))).toBeCloseTo(0.2);
    expect(contextLeft(fill(150_000, 200_000, 167_000))).toBeCloseTo(17 / 167, 3);
    expect(contextLeft(fill(190_000, 200_000, 167_000))).toBe(0);
    expect(contextLeft(fill(5_000, null))).toBeNull();
    expect(contextLeft(null)).toBeNull();
  });

  it('shows only at 20 % or less, and not while the context is compacted', () => {
    const session = new LiveSession('s1', (run) => run());
    session.timeline.apply([parse(turn(150_000))]);
    expect(render(ContextLeft, { props: { session } }).body).not.toContain('data-context-left');
    session.timeline.apply([parse(ev('usageUpdated', { contextTokens: 176_000 }))]);
    const low = render(ContextLeft, { props: { session } }).body;
    expect(low).toContain('data-context-left');
    expect(low).toContain('12% context left');
    session.timeline.compacting = true;
    expect(render(ContextLeft, { props: { session } }).body).not.toContain('data-context-left');
    // No usage yet: nothing.
    const fresh = new LiveSession('s2', (run) => run());
    expect(render(ContextLeft, { props: { session: fresh } }).body).not.toContain('data-context-left');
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

  it('only the Usage view calls it', () => {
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
      '../components/usage/usageReads.svelte.ts',
    ]);
    // The tab asks only while it is the shown tab; the composer's figure never asks.
    expect(sources['../components/chat/dock/ContextLeft.svelte']).not.toMatch(/usage\.|trackUsageReads/u);
    const tab = sources['../components/chat/panel/UsageTab.svelte'] ?? '';
    expect(tab).toMatch(/open = \$derived\(layout\.panelShown === 'context' && /u);
    const panel = sources['../components/shell/panels/ContextPanel.svelte'] ?? '';
    expect(panel).toMatch(/\{#if view === 'usage'\}\s*<UsageTab /u);
    // "Check" of an account's limits only from its button in Settings.
    expect(calls('limits.check(').sort()).toEqual(['../components/accounts/LimitsCard.svelte']);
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
  });
});

describe('plan limits are the account’s', () => {
  it('a chat’s rate limit events make no item of the chat; the Usage tab has no limits', () => {
    for (const kind of ['rateLimitUpdated', 'planUsageReported'])
      expect(chatEvent(ev(kind, { rateLimitType: 'five_hour', windows: [] }))).toBeNull();
    const session = new LiveSession('s1', (run) => run());
    session.timeline.apply([parse(turn(42_000))]);
    const html = render(UsageTab, { props: { session, cwd: null } }).body;
    expect(html).not.toMatch(/data-usage-limits|Plan limits|plan usage/iu);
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

describe('the end of a turn’s opened work', () => {
  it('says how long it took and its tokens; no cost, and no setting for one', () => {
    const html = render(WorkEnd, {
      props: { durationMs: 14_200, tokens: 12_400, first: false, last: true },
    }).body;
    expect(html).toContain('data-work-end');
    expect(html).toContain('14s');
    expect(html).toContain('12k tokens');
    expect(html).not.toContain('$');
    expect('showCostEstimate' in settings).toBe(false);
    const quiet = render(WorkEnd, { props: { durationMs: null, tokens: 0, first: true, last: true } }).body;
    expect(quiet).not.toContain('tokens');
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
