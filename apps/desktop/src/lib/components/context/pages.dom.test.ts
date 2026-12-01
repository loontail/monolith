// The pages of the Context panel in a DOM (review 4-1 item 1, A): the home lists everything in the
// context by size, with Loaded, Log and Session at its foot; the skills' row of the list shows
// Loaded's skills; "‹" and Esc go back to what opened the page, where it was scrolled; a line of
// "Needs you" shows its thing in Loaded with its detail.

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
  it('everything by size on the home; its skills’ row shows Loaded’s, and "‹" and Esc come back to it', async () => {
    layout.setContext({ page: 'home', open: [] });
    open(stopped());
    expect(all('[data-opens]').map((d) => d.getAttribute('data-opens'))).toEqual([
      'loaded',
      'log',
      'session',
    ]);
    expect($('[data-space-used]').textContent).toMatch(/42k\s*of 200k used/u);
    expect(all('[data-size]').map((r) => r.getAttribute('data-size'))).toEqual(['messages', 'skills']);
    expect($('[data-size="skills"]').textContent).toMatch(/1 skill\s*release-notes\s*2\.1k/u);
    await click('[data-size="skills"]');
    expect(page()).toBe('loaded');
    // The group opens, with the focus on its name.
    expect(layout.context.open).toEqual(['skills']);
    expect($('[data-item="skill:release-notes"]')).toBeTruthy();
    expect(document.activeElement?.closest('[data-group]')?.getAttribute('data-group')).toBe('skills');
    expect(document.activeElement?.getAttribute('aria-expanded')).toBe('true');
    await press('Escape');
    expect(page()).toBe('home');
    expect(document.activeElement?.getAttribute('data-size')).toBe('skills');
    // A page of the foot goes back to its button.
    await click('[data-opens="log"]');
    expect(page()).toBe('log');
    expect(focused()).toBe('Back to Context');
    await click('[data-context-back]');
    expect(page()).toBe('home');
    expect(document.activeElement?.getAttribute('data-opens')).toBe('log');
    // Esc on the home is the panel's (a floating panel closes): the page does not take it.
    const esc = await press('Escape');
    expect(esc.defaultPrevented).toBe(false);
  });

  it('a skill’s row in Loaded opens its detail: its file opens', async () => {
    layout.setContext({ page: 'loaded', open: ['skills'] });
    open(stopped());
    await click('[data-item="skill:release-notes"]');
    expect($('[data-item="skill:release-notes"]').getAttribute('aria-expanded')).toBe('true');
    expect($('[data-skill-open]').textContent).toContain('Open SKILL.md');
  });

  it('"Needs you": a failed hook’s Show opens it in Loaded, with its detail', async () => {
    layout.setContext({ page: 'home' });
    open(stopped());
    expect($('[data-group="attention"]').textContent).toMatch(/Needs you\s*1/u);
    expect($('[data-attention="hook:h-format"]').textContent).toMatch(/format\.ps1\s*hook failed\s*Show/u);
    await click('[data-attention="hook:h-format"] [data-attention-show]');
    expect(page()).toBe('loaded');
    expect($('[data-detail="hook:h-format"]')).toBeTruthy();
    expect(layout.context.open).toContain('hooks');
    await click('[data-context-back]');
    expect(page()).toBe('home');
    // The focus goes back to the Show that opened it.
    expect(document.activeElement?.getAttribute('data-reveals')).toBe('needs:hook:h-format');
  });
});
