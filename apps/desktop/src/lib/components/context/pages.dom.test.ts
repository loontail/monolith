// The pages of the Context panel in a DOM (review 4-1 item 1, A; the header's page, C): the home lists
// everything in the context by size, Compact now beside its figure and nothing at its foot; the
// header names the page ("Context / Overview") and its menu picks one of the four; the skills' row of
// the list shows Loaded's skills; Esc on a page goes home, the focus on the row that showed a thing
// of Loaded, else on the page menu, and so does a pick of Overview; a line of "Needs you" shows its
// thing in Loaded with its detail.

import { afterEach, describe, expect, it } from 'vitest';
import { chatEvent } from '$lib/chat/events';
import { $, all, cleanup, click, focused, press, show } from '@monolith/design-system/dom';
import type { Value } from '$lib/ipc/client';
import type { TabRef } from '$lib/layout/strip';
import type { SessionEvent } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { app, layout, sessions, ui } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat, project } from '$lib/testing';
import Frame from '../shell/fixtures/Frame.svelte';
import ContextView from './ContextView.svelte';

afterEach(async () => {
  layout.closePanel();
  await cleanup();
  layout.forceClose(layout.tabs.map((t: TabRef) => t.id));
  if (layout.chatId) layout.dropChat(layout.chatId);
  sessions.live.delete('s1');
  layout.setContext({ page: 'home' });
  app.projects = [];
  app.sessions = [];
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

/** The panel's body alone. */
function open(s: LiveSession): void {
  sessions.live.set('s1', s);
  show(SlotHarness, {
    component: ContextView,
    props: { context: { projectId: 'p1', chat: chat('s1', 'p1'), session: s } },
  });
}

/** The panel as the window has it: its header with the page menu, over its body. */
function inPanel(s: LiveSession): void {
  app.projects = [project('p1', 'atlas')];
  app.sessions = [chat('s1', 'p1')];
  sessions.live.set('s1', s);
  ui.openChat('s1', 'p1');
  layout.openPanel('context');
  show(Frame, {});
}

const page = () => $('[data-context-page]').getAttribute('data-context-page');
const pages = () => $('[data-context-pages]');
const rows = () => all('[role="menuitemradio"]');
const row = (name: string) => {
  const el = rows().find((r) => r.textContent?.trim() === name);
  if (!el) throw new Error(`no row ${name}`);
  return el;
};

describe('the home and its pages', () => {
  it('the header names the page, and its menu picks one of the four; the home has no foot', async () => {
    layout.setContext({ page: 'home', open: [] });
    inPanel(stopped());
    expect($('[data-panel-title]').textContent).toBe('Context');
    expect(pages().textContent?.trim()).toBe('Overview');
    expect(pages().getAttribute('aria-haspopup')).toBe('menu');
    // No tabs, no foot, no way back or title on a page: the header says where the panel is.
    expect(all('[data-opens], [data-foot], [role="tab"], [data-context-back], [data-page-title]')).toEqual(
      [],
    );
    // Compact now stands beside the figure, not in the header.
    expect($('[data-space-used]').parentElement?.querySelector('[data-compact-now]')).toBeTruthy();
    expect(all('[data-measure="panel-header"] [data-compact-now]')).toEqual([]);

    // The pointer: the menu opens on the page on screen, checked; a pick shows the page.
    await click(pages());
    expect(rows().map((r) => r.textContent?.trim())).toEqual(['Overview', 'Loaded', 'Log', 'Session']);
    expect(rows().map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false']);
    expect($('[role="menu"]').getAttribute('aria-label')).toBe('Pages');
    expect(focused()).toBe('Overview');
    await click(row('Session'));
    expect(page()).toBe('session');
    expect(pages().textContent?.trim()).toBe('Session');
    expect($('[data-group="session"]')).toBeTruthy();

    // The keys: Enter, Space and the down arrow open it on the page on screen; the arrows move,
    // Enter picks, and the focus comes back to the page menu.
    for (const key of ['Enter', ' ', 'ArrowDown']) {
      pages().focus();
      await press(key);
      expect(all('[role="menu"]'), key).toHaveLength(1);
      expect(focused(), key).toBe('Session');
      await press('Escape');
      expect(all('[role="menu"]'), key).toEqual([]);
      expect(page(), key).toBe('session');
    }
    pages().focus();
    await press('Enter');
    await press('ArrowUp');
    await press('Enter');
    expect(page()).toBe('log');
    expect(all('[role="menu"]')).toEqual([]);
    expect(document.activeElement).toBe(pages());

    // Esc on a page goes home, the focus on the page menu; on the page menu itself too.
    $('[data-log-filter] [role="radio"]').focus();
    await press('Escape');
    expect(page()).toBe('home');
    expect(document.activeElement).toBe(pages());
    expect(pages().textContent?.trim()).toBe('Overview');
    await click(pages());
    await click(row('Loaded'));
    expect(page()).toBe('loaded');
    expect(document.activeElement).toBe(pages());
    await press('Escape');
    expect(page()).toBe('home');
    expect(document.activeElement).toBe(pages());
    // Esc on the home is the panel's: the focus goes to its button.
    await press('Escape');
    expect(document.activeElement?.getAttribute('data-panel-button')).toBe('context');
  });

  it('the skills’ row of the list shows Loaded’s; Esc and a pick of Overview come back to it', async () => {
    layout.setContext({ page: 'home', open: [] });
    inPanel(stopped());
    expect($('[data-space-used]').textContent).toMatch(/42k\s*of 200k used/u);
    expect(all('[data-size]').map((r) => r.getAttribute('data-size'))).toEqual(['messages', 'skills']);
    expect($('[data-size="skills"]').textContent).toMatch(/1 skill\s*release-notes\s*2\.1k/u);
    await click('[data-size="skills"]');
    expect(page()).toBe('loaded');
    expect(pages().textContent?.trim()).toBe('Loaded');
    // The group opens, with the focus on its name.
    expect(layout.context.open).toEqual(['skills']);
    expect($('[data-item="skill:release-notes"]')).toBeTruthy();
    expect(document.activeElement?.closest('[data-group]')?.getAttribute('data-group')).toBe('skills');
    expect(document.activeElement?.getAttribute('aria-expanded')).toBe('true');
    await press('Escape');
    expect(page()).toBe('home');
    expect(document.activeElement?.getAttribute('data-size')).toBe('skills');
    // The menu's Overview goes back to it as well.
    await click('[data-size="skills"]');
    expect(page()).toBe('loaded');
    await click(pages());
    await click(row('Overview'));
    expect(page()).toBe('home');
    expect(document.activeElement?.getAttribute('data-size')).toBe('skills');
    // A page in between forgets it: home again, the focus comes back to the page menu.
    await click('[data-size="skills"]');
    await click(pages());
    await click(row('Log'));
    await click(pages());
    await click(row('Overview'));
    expect(page()).toBe('home');
    expect(document.activeElement).toBe(pages());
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
    await press('Escape');
    expect(page()).toBe('home');
    // The focus goes back to the Show that opened it.
    expect(document.activeElement?.getAttribute('data-reveals')).toBe('needs:hook:h-format');
    // Esc on the home is not the page's (a floating panel closes).
    const esc = await press('Escape');
    expect(esc.defaultPrevented).toBe(false);
  });
});
