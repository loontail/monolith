// Hard constraint 5 (accounts are identities, not capacity): no limit, notification
// or quit element offers an account action, and none names another account for a limit. Renders the
// rows of Settings and the Inbox, and scans the attention sources and strings.

import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { beforeAll, describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import { notConnected, useRuntime } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { accounts, app, attention, notices } from '$lib/stores';
import { chat } from '$lib/testing';
import { mockView, mockProfile } from '$lib/dev/mocks/accounts';
import InboxView from '$lib/components/inbox/InboxView.svelte';
import ChatRow from '$lib/components/shell/ChatRow.svelte';
import { tileOf } from '$lib/components/shell/side';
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

beforeAll(() => {
  const rt: Runtime = { ...notConnected, available: true };
  useRuntime(rt);
  const now = Date.now();
  // Two accounts: the rows name the chat's own, never the other.
  accounts.views = [
    mockView(mockProfile('mockwork', 'Work', '#2f6fd0', true, now), 'signedIn', now),
    mockView(mockProfile('mockhome', 'Personal', '#b03f8e', true, now), 'signedIn', now),
  ];
});

describe('hard constraint 5: notifications, the Inbox and their settings offer no account', () => {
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

  it('a chat that works names its project, its tokens and its own account, and offers only "Stop all"', () => {
    app.sessions = [
      chat('r1', 'p1', { title: 'Nightly audit', status: { state: 'working' } }, 0, { profileLabel: 'Work' }),
    ];
    app.loaded = app.chatsRead = true;
    try {
      const tab = { id: 'inbox', kind: 'inbox' as const, title: '', projectId: null };
      const markup = show(InboxView, { tab, visible: true });
      expect(markup).toContain('data-inbox-run="r1"');
      expect(markup).toContain('aria-label="Work"');
      expect(markup).not.toContain('Personal');
      expect(textOf(markup)).not.toMatch(ACCOUNT_ACTIONS);
      for (const b of buttons(markup)) expect(b).not.toMatch(ACCOUNT_ACTIONS);
    } finally {
      app.sessions = [];
      app.loaded = app.chatsRead = false;
    }
  });

  it('a chat a limit stopped says until when on its tile, names its own account and offers nothing', () => {
    const resetsAt = Date.now() + 3 * 60 * 60_000;
    const item = chat('l1', 'p1', { title: 'Migration' }, 0, {
      profileLabel: 'Work',
      limitStop: { resetsAt, window: 'five_hour' },
    });
    app.sessions = [item];
    try {
      const row = tileOf(item, { mark: 'failed' });
      const markup = show(ChatRow, { row, stop: true });
      expect(markup).toContain('data-chat-mark="failed"');
      // Its mark's name says until when (once), and its tooltip after its title.
      expect(markup).toMatch(/role="img" aria-label="Stopped at its limit until [^"]+"/u);
      expect(markup).toContain('data-tip="Migration — Stopped at its limit until');
      expect(markup).toContain('aria-label="Work"');
      expect(markup).not.toContain('Personal');
      expect(textOf(markup)).not.toMatch(ACCOUNT_ACTIONS);
      for (const b of buttons(markup)) expect(b).not.toMatch(ACCOUNT_ACTIONS);
    } finally {
      app.sessions = [];
    }
  });

  it('no attention, notification or quit string offers or names an account action', () => {
    const strings = Object.entries(en).filter(([key]) =>
      ['notify.', 'lifetime.', 'quit.', 'inbox.', 'mark.'].some((prefix) => key.startsWith(prefix)),
    );
    expect(strings.length).toBeGreaterThan(25);
    for (const [key, text] of strings) expect(text, key).not.toMatch(ACCOUNT_ACTIONS);
  });

  it("a limit's notice names its own account and the limit, nothing else", () => {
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
        // Its one is "Link" while no account exists (components/shell/first.dom.test.ts).
        '!/src/lib/components/shell/FirstSteps.svelte',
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
    // Forking is an action; a sign that a chat is a fork (the side bar's rows) is not.
    const actions =
      /linkAccount|openLink|signInAgain|accounts\.ask|logout\(|remove\(|\.resolve\(|continueIn|forkAndFocus|\.branch\(/u;
    for (const [path, text] of Object.entries(sources)) expect(text, path).not.toMatch(actions);
  });
});
