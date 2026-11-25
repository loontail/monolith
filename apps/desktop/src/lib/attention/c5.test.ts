// Hard constraint 5 (accounts are identities, not capacity), W3-11 Accept: no limit, notification
// or quit element offers an account action, and none names another account for a limit. Renders the
// rows of Settings and the Inbox, and scans the attention sources and strings.

import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { beforeAll, describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import { notConnected, useRuntime } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { PlanWindow, ProfileView } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { accounts, app, attention, notices, sessions } from '$lib/stores';
import { chat } from '$lib/testing';
import { mockView, mockProfile } from '$lib/dev/mocks/accounts';
import InboxView from '$lib/components/inbox/InboxView.svelte';
import NotifyRows from '$lib/components/settings/general/NotifyRows.svelte';
import WindowRows from '$lib/components/settings/general/WindowRows.svelte';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (component: Component<any>, props: Record<string, unknown> = {}) =>
  render(SlotHarness, { props: { component, props } }).body;
const textOf = (html: string): string =>
  html
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
const buttons = (markup: string): string[] =>
  [...markup.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map((m) => textOf(m[1] ?? '')).filter(Boolean);

/** Words that would offer another account, a switch, a move or an account action. */
const ACCOUNT_ACTIONS =
  /another account|other account|switch account|switch to|move to|continue in|use account|add an account|add account|sign in with|log in|new chats use|default for new chats|sign out|log out|remove/iu;

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const full = (window: string, extra: Partial<PlanWindow> = {}): PlanWindow => ({
  window,
  label: null,
  usedPercent: 100,
  resetsAt: NOW + 2 * 60 * 60_000,
  status: 'rejected',
  at: NOW - 60_000,
  ...extra,
});
let work: ProfileView;
let home: ProfileView;

beforeAll(() => {
  const rt: Runtime = { ...notConnected, available: true };
  useRuntime(rt);
  work = mockView(mockProfile('mockwork', 'Work', '#2f6fd0', true, NOW), 'signedIn', NOW, {
    loginExpiresAt: NOW + 2 * DAY,
  });
  home = mockView(mockProfile('mockhome', 'Personal', '#b03f8e', true, NOW), 'signedIn', NOW, {
    loginExpiresAt: NOW + 40 * DAY,
  });
  accounts.views = [work, home];
  // Work's five-hour window refused; Personal has room.
  sessions.usage.apply('mockwork', [full('five_hour'), full('seven_day', { usedPercent: 64, status: null })]);
  sessions.usage.apply('mockhome', [full('five_hour', { usedPercent: 12, status: null })]);
});

describe('C5: notifications, the Inbox and their settings offer no account (W3-11)', () => {
  it('the rows of Settings offer nothing of the kind', () => {
    for (const markup of [show(NotifyRows), show(WindowRows)]) {
      expect(textOf(markup)).not.toBe('');
      expect(textOf(markup)).not.toMatch(ACCOUNT_ACTIONS);
      for (const b of buttons(markup)) expect(b).not.toMatch(ACCOUNT_ACTIONS);
    }
  });

  it('a row of the Inbox names its own account and only opens its chat', () => {
    app.sessions = [
      chat('n1', 'p1', { title: 'Review', status: { state: 'blocked', kind: 'permission' } }, 0, {
        profileLabel: 'Work',
      }),
    ];
    app.loaded = app.chatsRead = true;
    try {
      const tab = { id: 'inbox', kind: 'inbox' as const, title: '', projectId: null };
      const markup = show(InboxView, { tab, visible: true });
      expect(markup).toContain('data-inbox-row="n1"');
      expect(markup).toContain('aria-label="Work"');
      expect(markup).not.toContain('Personal');
      expect(textOf(markup)).not.toMatch(ACCOUNT_ACTIONS);
      expect(buttons(markup)).toEqual(['Needs you Review']);
    } finally {
      app.sessions = [];
      app.loaded = app.chatsRead = false;
    }
  });

  it('a chat that works names its project and its tokens, and offers only "Stop all" (AI-3)', () => {
    app.sessions = [
      chat('r1', 'p1', { title: 'Nightly audit', status: { state: 'working' } }, 0, { profileLabel: 'Work' }),
    ];
    app.loaded = app.chatsRead = true;
    try {
      const tab = { id: 'inbox', kind: 'inbox' as const, title: '', projectId: null };
      const markup = show(InboxView, { tab, visible: true });
      expect(markup).toContain('data-inbox-run="r1"');
      expect(markup).not.toContain('Personal');
      expect(textOf(markup)).not.toMatch(ACCOUNT_ACTIONS);
      for (const b of buttons(markup)) expect(b).not.toMatch(ACCOUNT_ACTIONS);
    } finally {
      app.sessions = [];
      app.loaded = app.chatsRead = false;
    }
  });

  it('no attention, notification or quit string offers or names an account action', () => {
    const strings = Object.entries(en).filter(([key]) =>
      ['notify.', 'lifetime.', 'quit.', 'inbox.', 'mark.'].some((prefix) => key.startsWith(prefix)),
    );
    expect(strings.length).toBeGreaterThan(25);
    for (const [key, text] of strings) expect(text, key).not.toMatch(ACCOUNT_ACTIONS);
  });

  it("a limit's notice names its own account and the limit, nothing else (AI-4)", () => {
    notices.items = [];
    const work = { profileId: 'mockwork', label: 'Work', sessionId: null };
    attention.onLimitReset({ ...work, window: null, notice: true });
    attention.onLimitReset({ ...work, window: 'Opus', notice: true });
    const texts = notices.items.map((n) => n.text);
    expect(texts).toEqual(['Work: the limit has reset', 'Work: the Opus limit has reset']);
    for (const text of texts) {
      expect(text).not.toContain('Personal');
      expect(text).not.toMatch(ACCOUNT_ACTIONS);
    }
    // Windows said it.
    attention.onLimitReset({ ...work, window: 'Sonnet', notice: false });
    expect(notices.items).toHaveLength(2);
  });

  it('the Inbox and the attention sources call no account action', () => {
    const sources = import.meta.glob<string>(
      [
        '/src/lib/components/inbox/*.svelte',
        '/src/lib/attention/inbox.ts',
        '/src/lib/agents/words.ts',
        '/src/lib/components/shell/*.{svelte,ts}',
        '!/src/lib/components/shell/*.test.ts',
        // Its one account command is Search's "Link an AI account" (components/shell/registry.test.ts).
        '!/src/lib/components/shell/commands.ts',
        '/src/lib/components/settings/general/*.svelte',
        '/src/lib/components/QuitDialog.svelte',
        '/src/lib/quit/*.ts',
        '/src/lib/stores/attention.svelte.ts',
        '/src/lib/stores/windowOptions.svelte.ts',
        '/src/lib/attention/model.ts',
      ],
      { query: '?raw', import: 'default', eager: true },
    );
    expect(Object.keys(sources).length).toBeGreaterThanOrEqual(25);
    const actions =
      /addAccount|openAdd|signInAgain|startSignIn|ui\.defaultProfile|setProjectDefault|setRules|logout\(|remove\(|\.resolve\(|continueIn|fork/u;
    for (const [path, text] of Object.entries(sources)) expect(text, path).not.toMatch(actions);
  });
});
