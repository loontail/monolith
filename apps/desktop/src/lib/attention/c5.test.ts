// Hard constraint 5 (accounts are identities, not capacity), W3-11 Accept: no limit,
// notification or status-bar element offers an account action, and none names another
// account for a limit. Renders the status bar's items on the server with a limit reached and a
// sign-in about to end, and scans the attention sources and strings.

import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { beforeAll, describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import { notConnected, useRuntime } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { PlanWindow, ProfileView } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { accounts, attention, cli, notices, sessions, settings, win } from '$lib/stores';
import { mockView, mockProfile } from '$lib/dev/mocks/accounts';
import StatusBar from '$lib/components/StatusBar.svelte';
import NotifyRows from '$lib/components/settings/general/NotifyRows.svelte';
import WindowRows from '$lib/components/settings/general/WindowRows.svelte';
import AccountDetails from '$lib/components/statusbar/AccountDetails.svelte';
import AccountsItem from '$lib/components/statusbar/AccountsItem.svelte';
import CliItem from '$lib/components/statusbar/CliItem.svelte';
import { STATUSBAR_CONTEXT, STATUSBAR_END, STATUSBAR_START } from '$lib/components/statusbar/slots';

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
  work = mockView(mockProfile('mockwork', 'Work', '#5b8def', true, NOW), 'signedIn', NOW, {
    loginExpiresAt: NOW + 2 * DAY,
  });
  home = mockView(mockProfile('mockhome', 'Personal', '#c26fd6', true, NOW), 'signedIn', NOW, {
    loginExpiresAt: NOW + 40 * DAY,
  });
  accounts.views = [work, home];
  // Work's five-hour window refused; Personal has room.
  sessions.usage.apply('mockwork', [full('five_hour'), full('seven_day', { usedPercent: 64, status: null })]);
  sessions.usage.apply('mockhome', [full('five_hour', { usedPercent: 12, status: null })]);
  cli.info = {
    selected: 'C:\\Users\\<user>\\.local\\bin\\claude.exe',
    version: '2.1.400',
    gate: '2.1.330',
    meetsGate: true,
    problem: null,
    candidates: [],
    overrideActive: false,
    thinkingDisplay: true,
    verifiedVersion: '2.1.331',
  };
});

describe('C5: the status bar and notifications offer no account (W3-11)', () => {
  it('renders the bar with its items', () => {
    const bar = show(StatusBar);
    expect(bar).toContain('data-status-bar');
    expect(bar).toContain('data-status-account="mockwork"');
    expect(bar).toContain('data-status-cli="ok"');
    expect(STATUSBAR_START.map((e) => e.id)).toEqual(['accounts', 'running']);
    expect(STATUSBAR_CONTEXT.map((e) => e.id)).toEqual(['lsp', 'editor']);
    expect(STATUSBAR_END.map((e) => e.id)).toEqual(['policy', 'cli']);
  });

  it('a reached limit names only its own account and offers no account action', () => {
    const markup = show(AccountsItem);
    const items = [
      ...markup.matchAll(/<button[^>]*data-status-account="([^"]+)"[^>]*>([\s\S]*?)<\/button>/gu),
    ];
    expect(items.map((m) => m[1])).toEqual(['mockwork', 'mockhome']);
    const workItem = textOf(items[0]?.[2] ?? '');
    expect(workItem).toContain('Work');
    expect(workItem).toContain('5h limit reached');
    expect(workItem).toContain('Sign-in may end any time');
    expect(workItem).not.toContain('Personal');
    expect(textOf(items[1]?.[2] ?? '')).not.toContain('Work');
    // Each item's label names its own account only.
    const labels = [...markup.matchAll(/aria-label="([^"]*)"/gu)].map((m) => m[1] ?? '');
    expect(labels.find((l) => l.startsWith('Work'))).not.toContain('Personal');
    for (const text of [textOf(markup), ...buttons(markup), ...labels])
      expect(text).not.toMatch(ACCOUNT_ACTIONS);
  });

  it("an account's popover shows its own limits and sign-in, and only a link to Settings", () => {
    const markup = show(AccountDetails, {
      view: work,
      windows: sessions.usage.of('mockwork'),
      now: NOW,
      onSettings: () => {},
    });
    const text = textOf(markup);
    expect(text).toContain('Limit reached');
    expect(text).toContain('may end any time now');
    expect(text).not.toContain('Personal');
    expect(text).not.toMatch(ACCOUNT_ACTIONS);
    expect(buttons(markup)).toEqual(['Open Settings › Accounts']);
  });

  it('the CLI item and the rows of Settings offer nothing of the kind', () => {
    for (const markup of [show(CliItem), show(NotifyRows), show(WindowRows)]) {
      expect(textOf(markup)).not.toBe('');
      expect(textOf(markup)).not.toMatch(ACCOUNT_ACTIONS);
      for (const b of buttons(markup)) expect(b).not.toMatch(ACCOUNT_ACTIONS);
    }
  });

  it('no attention, notification or quit string offers or names an account action', () => {
    const strings = Object.entries(en).filter(([key]) =>
      ['attention.', 'notify.', 'lifetime.', 'quit.'].some((prefix) => key.startsWith(prefix)),
    );
    expect(strings.length).toBeGreaterThan(50);
    for (const [key, text] of strings) expect(text, key).not.toMatch(ACCOUNT_ACTIONS);
  });

  it("a limit's notice names its own account and the limit, nothing else (AI-4)", () => {
    notices.items = [];
    win.focused = true;
    win.visible = true;
    settings.notifyLimitResets = true;
    attention.onLimitReset({ profileId: 'mockwork', label: 'Work', window: null, sessionId: null });
    attention.onLimitReset({ profileId: 'mockwork', label: 'Work', window: 'Opus', sessionId: null });
    const texts = notices.items.map((n) => n.text);
    expect(texts).toEqual(['Work: the limit has reset', 'Work: the Opus limit has reset']);
    for (const text of texts) {
      expect(text).not.toContain('Personal');
      expect(text).not.toMatch(ACCOUNT_ACTIONS);
    }
    win.focused = false;
    attention.onLimitReset({ profileId: 'mockwork', label: 'Work', window: 'Sonnet', sessionId: null });
    expect(notices.items).toHaveLength(2);
  });

  it('the status bar and attention sources call no account action', () => {
    const sources = import.meta.glob<string>(
      [
        '/src/lib/components/StatusBar.svelte',
        '/src/lib/components/statusbar/*.{svelte,ts}',
        '/src/lib/components/policy/PolicyBadge.svelte',
        '/src/lib/components/settings/general/*.svelte',
        '/src/lib/components/QuitDialog.svelte',
        '/src/lib/quit/*.ts',
        '/src/lib/stores/attention.svelte.ts',
        '/src/lib/stores/windowOptions.svelte.ts',
        '/src/lib/attention/model.ts',
      ],
      { query: '?raw', import: 'default', eager: true },
    );
    expect(Object.keys(sources).length).toBeGreaterThanOrEqual(10);
    const actions =
      /addAccount|openAdd|signInAgain|startSignIn|setDefaultProfile|setProjectDefault|setRules|logout\(|remove\(|\.resolve\(|continueIn|fork/u;
    for (const [path, text] of Object.entries(sources)) expect(text, path).not.toMatch(actions);
  });
});
