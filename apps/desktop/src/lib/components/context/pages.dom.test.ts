// The pages of the Context panel in a DOM (32a C, 32b B): the home's rows open Usage, Loaded, Log
// and Session; a consumer's row in Usage opens its page; "‹" and Esc go back to the row that opened
// the page, where it was scrolled; "Needs attention" opens its thing in Loaded with its detail.

import { afterEach, describe, expect, it } from 'vitest';
import { chatEvent } from '$lib/chat/events';
import { $, all, cleanup, click, focused, press, show } from '$lib/components/ui/dom';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { layout, sessions } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat } from '$lib/testing';
import ContextView from './ContextView.svelte';

afterEach(async () => {
  sessions.live.delete('s1');
  layout.setContext({ page: 'home' });
  await cleanup();
});

let seq = 0;
function ev(kind: string, payload: Record<string, Value>): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: seq * 1000,
    sessionId: 's1',
    turnId: null,
    itemId: null,
    kind: kind === 'contextUsageReported' ? { type: kind } : { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
  };
}

/** A chat that stopped, with a context report (its Messages breakdown too) and a failed hook run. */
function stopped(): LiveSession {
  const s = new LiveSession('s1', (run) => run());
  const report = chatEvent(
    ev('contextUsageReported', {
      totalTokens: 42_000,
      maxTokens: 200_000,
      autoCompactThreshold: 167_000,
      autoCompactEnabled: true,
      categories: [
        { id: 'messages', name: 'Messages', tokens: 22_100, kind: 'used' },
        { id: 'skills', name: 'Skills', tokens: 2_100, kind: 'used' },
      ],
      skills: {
        included: 1,
        items: [
          { name: 'release-notes', source: 'projectSettings', path: 'C:\\src\\a\\SKILL.md', tokens: 600 },
        ],
      },
      messageBreakdown: {
        toolCallTokens: 1_800,
        toolResultTokens: 14_300,
        attachmentTokens: 900,
        assistantMessageTokens: 4_200,
        userMessageTokens: 900,
        toolCallsByType: [{ name: 'Read', callTokens: 600, resultTokens: 8_000 }],
        attachmentsByType: [{ name: 'skill_listing', tokens: 900 }],
      },
    }),
  );
  if (!report) throw new Error('no report');
  s.timeline.apply([report]);
  s.parts.context.files = {
    hooks: [
      {
        id: 'h-format',
        event: 'PostToolUse',
        matcher: 'Write',
        kind: 'command',
        label: 'format.ps1',
        argCount: 0,
        scope: { kind: 'project', projectId: null, label: '' },
        file: '.claude/settings.json',
      },
    ],
    skillsOff: [],
    serversOff: [],
    plugins: [],
    allHooksOff: null,
    problems: [],
  } as never;
  s.parts.context.hookRuns = [
    {
      id: 'r1',
      event: 'PostToolUse',
      name: 'PostToolUse:Write',
      outcome: 'failed',
      exitCode: 1,
      startedAt: 1_000,
      durationMs: 40,
      process: 1,
      order: null,
    },
  ];
  return s;
}

function open(s: LiveSession): void {
  sessions.live.set('s1', s);
  show(SlotHarness, {
    component: ContextView,
    props: { context: { projectId: 'p1', chat: chat('s1', 'p1'), session: s } },
  });
}

const page = () => $('[data-context-page]').getAttribute('data-context-page');

describe('the home and its pages', () => {
  it('Usage, then Messages; back with "‹" and Esc to the row that opened each', async () => {
    layout.setContext({ page: 'home' });
    open(stopped());
    expect(all('[data-opens]').map((d) => d.getAttribute('data-opens'))).toEqual([
      'usage',
      'loaded',
      'log',
      'session',
    ]);
    expect($('[data-opens="usage"]').textContent).toContain('42k of 200k · compacts at 167k');
    await click('[data-opens="usage"]');
    expect(page()).toBe('usage');
    expect(focused()).toBe('Back to Context');
    await click('[data-opens="usage:messages"]');
    expect(page()).toBe('usage:messages');
    expect($('[data-page-head]').textContent).toContain('Messages');
    expect(all('[data-kind]').map((r) => r.getAttribute('data-kind'))).toEqual([
      'results',
      'answers',
      'calls',
      'user',
      'attachments',
    ]);
    expect($('[data-tool="Read"]').textContent).toContain('8.6k');
    expect($('[data-attachment="skill_listing"]')).toBeTruthy();
    await press('Escape');
    expect(page()).toBe('usage');
    expect(document.activeElement?.getAttribute('data-opens')).toBe('usage:messages');
    await click('[data-context-back]');
    expect(page()).toBe('home');
    expect(document.activeElement?.getAttribute('data-opens')).toBe('usage');
    // Esc on the home is the panel's (a floating panel closes): the page does not take it.
    const esc = await press('Escape');
    expect(esc.defaultPrevented).toBe(false);
  });

  it('a skill’s row opens its detail: its file opens, built-in or not', async () => {
    layout.setContext({ page: 'usage:skills' });
    open(stopped());
    expect($('[data-page-head]').textContent).toMatch(/Skills\s*2\.1k/u);
    expect($('[data-page-share]').textContent).toBe('1% of the window · 1 skill in the list');
    await click('[data-item="skill:release-notes"]');
    expect($('[data-item="skill:release-notes"]').getAttribute('aria-expanded')).toBe('true');
    expect($('[data-skill-open]').textContent).toContain('Open SKILL.md');
  });

  it('"Needs attention" opens a failed hook in Loaded, with its detail', async () => {
    layout.setContext({ page: 'home' });
    open(stopped());
    expect($('[data-attention="hook:h-format"]').textContent).toContain(
      'PostToolUse hook · Failed, exit code 1',
    );
    await click('[data-attention="hook:h-format"]');
    expect(page()).toBe('loaded');
    expect($('[data-detail="hook:h-format"]')).toBeTruthy();
    expect(layout.context.open).toContain('hooks');
    await click('[data-context-back]');
    expect(page()).toBe('home');
  });
});
