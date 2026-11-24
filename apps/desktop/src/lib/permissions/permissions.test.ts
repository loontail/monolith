// W3-07 (roadmap "Accept"): the Permissions view lists the rules with their sources, marks
// session grants and managed rules read-only, reads only while it is open (D1, ADR 0009),
// and no IPC can save a rule (roadmap L2). Cards link to it filtered; elicitations from the
// chat's own channel show the server's copy, their form order and their confirmation.

import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatEvent } from '$lib/chat/events';
import { formModel } from '$lib/cards/schemaForm';
import { cardHeadline, elicitationPayload } from '$lib/cards/model';
import InteractionCard from '$lib/components/cards/InteractionCard.svelte';
import PermissionsTab from '$lib/components/permissions/PermissionsTab.svelte';
import { elicitationFormCard, elicitationUrlCard, permissionCard } from '$lib/dev/mocks/cards';
import { en } from '$lib/i18n/en';
import { commands } from '$lib/ipc/bindings';
import { notConnected, runtime, useRuntime } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type {
  InteractionRequest,
  PermissionRule,
  PermissionRules,
  Result,
  SessionEvent,
} from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { permissions, sessions, ui } from '$lib/stores';
import { PermissionsStore } from '$lib/stores/permissions.svelte';
import { LiveSession, type CardEntry } from '$lib/stores/sessions.svelte';
import {
  BEHAVIOR_LABELS,
  folderRows,
  matchesFilter,
  ruleCounts,
  ruleReading,
  ruleSections,
  ruleWhere,
  SOURCE_FILES,
  SOURCE_LABELS,
  WHERE_LABELS,
} from './model';
import { PermissionReads } from './reads';

const rule = (
  behavior: PermissionRule['behavior'],
  source: string,
  text: string,
  extra: Partial<PermissionRule> = {},
): PermissionRule => ({
  behavior,
  source,
  rule: text,
  description: null,
  editability:
    source === 'session' || source === 'cliArg'
      ? 'session'
      : ['userSettings', 'projectSettings', 'localSettings'].includes(source)
        ? 'persistent'
        : 'readonly',
  notInEffect: false,
  ...extra,
});

const RULES: PermissionRules = {
  rules: [
    rule('deny', 'flagSettings', 'Read(//c/dh/db/**)'),
    rule('allow', 'userSettings', 'mcp__tracker'),
    rule('allow', 'session', 'Bash(npm test:*)', {
      description: { prefix: 'Any Bash command starting with ', emphasis: 'npm test', suffix: null },
    }),
    rule('allow', 'localSettings', 'Bash(git status:*)', { notInEffect: true }),
    rule('ask', 'projectSettings', 'Bash(git push:*)'),
    rule('allow', 'policySettings', 'WebFetch(domain:example.com)'),
    rule('deny', 'cliArg', 'Read(//c/dh/profiles/other/**)'),
    rule('allow', 'somethingNew', 'Grep'),
    rule('allow', 'session', 'Bash(echo a\u202Eb)'),
  ],
  workspaceDirectories: [
    { path: 'C:\\notes', source: 'cliArg' },
    { path: 'C:\\shared', source: 'session' },
  ],
  originalCwd: 'C:\\src\\project',
  managedOnly: true,
  errors: [
    {
      file: 'C:\\src\\project\\.claude\\settings.json',
      path: 'permissions.allow',
      message: 'Expected array',
    },
  ],
  withheld: true,
  truncated: false,
  readAt: 1_800_000_000_000,
};

describe('the rules model', () => {
  it('groups Allow, Ask and Deny, each by scope in the fixed order', () => {
    const sections = ruleSections(RULES);
    expect(sections.map((s) => s.behavior)).toEqual(['allow', 'ask', 'deny']);
    const allow = sections[0];
    expect(allow?.groups.map((g) => g.source)).toEqual([
      'session',
      'localSettings',
      'userSettings',
      'policySettings',
      'somethingNew',
    ]);
    expect(allow?.count).toBe(6);
    expect(sections[2]?.groups.map((g) => g.source)).toEqual(['cliArg', 'flagSettings']);
    // Every section stays, empty or not.
    expect(ruleSections(null).map((s) => [s.behavior, s.count])).toEqual([
      ['allow', 0],
      ['ask', 0],
      ['deny', 0],
    ]);
  });

  it('says why a rule is not changed here: managed, this chat only, launch settings, its file', () => {
    expect(ruleWhere(rule('allow', 'policySettings', 'x'))).toBe('managed');
    expect(ruleWhere(rule('allow', 'session', 'x'))).toBe('session');
    expect(ruleWhere(rule('deny', 'cliArg', 'x'))).toBe('session');
    expect(ruleWhere(rule('deny', 'flagSettings', 'x'))).toBe('launch');
    expect(ruleWhere(rule('allow', 'localSettings', 'x'))).toBe('file');
    expect(ruleWhere(rule('allow', 'command', 'x'))).toBe('command');
    expect(ruleWhere({ source: 'newer', editability: 'persistent' })).toBe('file');
    expect(ruleWhere({ source: 'newer', editability: 'readonly' })).toBe('other');
    for (const key of [
      ...Object.values(SOURCE_LABELS),
      ...Object.values(SOURCE_FILES),
      ...Object.values(WHERE_LABELS),
      ...Object.values(BEHAVIOR_LABELS),
    ])
      expect(en[key], key).toBeTypeOf('string');
  });

  it('filters by tool, rule text, an MCP server rule and the reading', () => {
    const bash = rule('allow', 'session', 'Bash(npm test:*)', {
      description: { prefix: 'Any Bash command starting with', emphasis: 'npm test', suffix: null },
    });
    expect(matchesFilter(bash, '')).toBe(true);
    expect(matchesFilter(bash, 'bash')).toBe(true);
    expect(matchesFilter(bash, 'Read')).toBe(false);
    expect(matchesFilter(bash, 'starting with')).toBe(true);
    // The reading as shown, across the rule's own words (F13).
    expect(matchesFilter(bash, 'starting with npm')).toBe(true);
    // A card's MCP tool finds the server-wide rule.
    expect(matchesFilter(rule('allow', 'userSettings', 'mcp__tracker'), 'mcp__tracker__search')).toBe(true);
    expect(matchesFilter(rule('allow', 'userSettings', 'mcp__tracker'), 'mcp__other__search')).toBe(false);
    expect(ruleCounts(RULES, 'Bash')).toEqual({ shown: 4, total: 9 });
    expect(ruleSections(RULES, 'git push').map((s) => s.count)).toEqual([0, 1, 0]);
  });

  it('reads the CLI’s description with its own spaces (F13)', () => {
    const read = (prefix: string, emphasis: string | null, suffix: string | null = null) =>
      ruleReading({ prefix, emphasis, suffix });
    expect(read('Any Bash command starting with ', 'npm test')).toBe(
      'Any Bash command starting with npm test',
    );
    expect(read('Any Bash command starting with', 'npm test')).toBe(
      'Any Bash command starting with npm test',
    );
    expect(read('Reads (', 'docs', ') only')).toBe('Reads (docs) only');
    expect(read('Any use', null)).toBe('Any use');
    expect(read('The tool ', 'Grep', 'everywhere')).toBe('The tool Grep everywhere');
  });

  it('lists the reported folders, then the chat’s own ones not reported yet', () => {
    expect(folderRows(RULES, ['c:\\NOTES\\', 'D:\\later'])).toEqual([
      { path: 'C:\\notes', source: 'cliArg', listed: true },
      { path: 'C:\\shared', source: 'session', listed: false },
      { path: 'D:\\later', source: null, listed: true },
    ]);
    expect(folderRows(null, [])).toEqual([]);
  });
});

describe('reads of an open Permissions view (D1)', () => {
  it('asks once per open, never while hidden or not ready', () => {
    const ask = vi.fn();
    const view = new PermissionReads(ask);
    expect(view.update('s1', false, true)).toBe(false);
    expect(view.update('s1', true, false)).toBe(false);
    expect(view.update(null, true, true)).toBe(false);
    expect(ask).not.toHaveBeenCalled();
    expect(view.update('s1', true, true)).toBe(true);
    // Re-renders of the same open: nothing.
    for (let i = 0; i < 5; i++) expect(view.update('s1', true, true)).toBe(false);
    expect(ask.mock.calls).toEqual([['s1']]);
  });

  it('asks again after a close and open, another chat, or a new process', () => {
    const ask = vi.fn();
    const view = new PermissionReads(ask);
    view.update('s1', true, true);
    view.update('s1', false, true);
    view.update('s1', true, true);
    view.update('s2', true, true);
    // The process ended and a new one became ready.
    view.update('s2', true, false);
    view.update('s2', true, true);
    expect(ask.mock.calls).toEqual([['s1'], ['s1'], ['s2'], ['s2']]);
  });

  it('Refresh asks only while the view is open and the process ready', () => {
    const ask = vi.fn();
    const view = new PermissionReads(ask);
    expect(view.refresh()).toBe(false);
    view.update('s1', true, true);
    expect(view.refresh()).toBe(true);
    view.update('s1', true, false);
    expect(view.refresh()).toBe(false);
    view.dispose();
    expect(view.refresh()).toBe(false);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('only the Permissions views read, through PermissionReads', () => {
    const sources = import.meta.glob('../**/*.{svelte,ts}', {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    const production = Object.entries(sources).filter(
      ([f]) => !f.endsWith('.test.ts') && !f.includes('/dev/'),
    );
    const calls = (needle: string) =>
      production
        .filter(([, code]) => code.includes(needle))
        .map(([f]) => f)
        .sort();
    expect(calls('permissions.read(')).toEqual(['../components/permissions/permissionReads.svelte.ts']);
    expect(calls('permissions.rules(')).toEqual(['../stores/permissions.svelte.ts']);
    expect(calls('sessionPermissionRules(')).toEqual(['../runtime/ipc.ts']);
    expect(calls('trackPermissionReads(')).toEqual([
      '../components/permissions/PermissionsSection.svelte',
      '../components/permissions/PermissionsTab.svelte',
      '../components/permissions/permissionReads.svelte.ts',
    ]);
    const tab = sources['../components/permissions/PermissionsTab.svelte'] ?? '';
    expect(tab).toMatch(/ui\.panelOpen && ui\.panelTab === 'permissions'/u);
    const section = sources['../components/permissions/PermissionsSection.svelte'] ?? '';
    expect(section).toMatch(/ui\.settingsOpen && ui\.section === 'permissions'/u);
    // No timer drives a read.
    for (const file of ['../permissions/reads.ts', '../components/permissions/permissionReads.svelte.ts'])
      expect(sources[file] ?? '', file).not.toMatch(/setTimeout|setInterval/u);
  });
});

describe('no write path (roadmap L2)', () => {
  it('no command saves a permission rule, and the port only reads', () => {
    const named = Object.keys(commands)
      .filter((name) => /permission/i.test(name))
      .sort();
    expect(named).toEqual(['sessionPermissionRules', 'sessionSetPermissionMode']);
    expect(Object.keys(notConnected.permissions)).toEqual(['rules']);
    const store = Object.getOwnPropertyNames(PermissionsStore.prototype).sort();
    expect(store).toEqual(['constructor', 'forget', 'of', 'openFor', 'read']);
  });
});

describe('the store', () => {
  const before = runtime();
  afterEach(() => useRuntime(before));
  const withRules = (answer: () => Promise<Result<PermissionRules | null>>) =>
    useRuntime({ ...notConnected, available: true, permissions: { rules: answer } } as Runtime);

  it('keeps the list on a too-soon read and shows other failures', async () => {
    const store = new PermissionsStore({ rt: runtime, openTab: () => {} });
    withRules(async () => ({ status: 'ok', data: RULES }));
    await store.read('s1');
    expect(store.of('s1')).toMatchObject({ rules: RULES, error: null, loading: false, notRunning: false });
    withRules(async () => ({
      status: 'error',
      error: { kind: 'refused', code: 'tooSoon', message: 'soon' },
    }));
    await store.read('s1');
    expect(store.of('s1')).toMatchObject({ rules: RULES, error: null });
    withRules(async () => ({
      status: 'error',
      error: { kind: 'refused', code: 'controlRequestRefused', message: 'unsupported' },
    }));
    await store.read('s1');
    expect(store.of('s1').error?.code).toBe('controlRequestRefused');
    expect(store.of('s1').rules).toBe(RULES);
    withRules(async () => ({ status: 'ok', data: null }));
    await store.read('s1');
    expect(store.of('s1')).toMatchObject({ notRunning: true, rules: RULES, error: null });
    expect(store.of('other')).toMatchObject({ rules: null, loading: false });
  });

  it('“View rules…” opens the Permissions tab filtered to the tool', () => {
    const openTab = vi.fn();
    const store = new PermissionsStore({ rt: runtime, openTab });
    store.openFor('s1', ' Bash ');
    expect(store.filter).toBe('Bash');
    expect(openTab).toHaveBeenCalledWith('s1');
    // The app's store opens the panel on the tab (the open view then reads).
    ui.panelOpen = false;
    permissions.openFor('s-none', 'Read');
    expect(ui.panelTab).toBe('permissions');
    expect(ui.panelOpen).toBe(true);
    expect(permissions.filter).toBe('Read');
    permissions.filter = '';
  });
});

describe('the Permissions tab', () => {
  const before = runtime();
  afterEach(() => useRuntime(before));

  async function tab(rules: PermissionRules, filter = ''): Promise<string> {
    const session = new LiveSession(`tab-${Math.random()}`);
    session.running = true;
    session.state = 'idle';
    session.options = { ...session.options, addDirs: ['C:\\notes', 'D:\\later'] };
    useRuntime({
      ...notConnected,
      available: true,
      permissions: { rules: async () => ({ status: 'ok', data: rules }) },
    } as Runtime);
    await permissions.read(session.id);
    permissions.filter = filter;
    const html = render(PermissionsTab, { props: { session, cwd: null } }).body.replace(/<!--[^>]*-->/g, '');
    permissions.filter = '';
    return html;
  }

  it('lists rules with their sources and marks session, managed and not-in-effect rules', async () => {
    const html = await tab(RULES);
    for (const text of [
      'Bash(npm test:*)',
      'Any Bash command starting with',
      'This chat',
      'Ends when Claude Code restarts',
      'Your organization',
      'Managed by your organization',
      'Saved in .claude\\settings.local.json',
      'Monolith’s launch settings',
      'Other (somethingNew)',
      'Not in effect',
      'Your organization allows only its own rules.',
      'Claude Code left part of this list out.',
      'Settings files Claude Code skipped',
      'Expected array',
      'C:\\src\\project',
      'From the next start of this chat',
      'Monolith never changes these rules.',
    ])
      expect(html, text).toContain(text);
    // F13: the reading runs into the bold part with the CLI's one space, no more.
    const reading = /data-rule-reading[^>]*>([\s\S]*?)<\/p>/u.exec(html)?.[1] ?? '';
    expect(reading.replace(/<[^>]*>/gu, '').trim()).toBe('Any Bash command starting with npm test');
    expect(reading).toMatch(/starting with <strong[^>]*>npm test<\/strong>/u);
    // A hidden character in a rule shows as a token, never raw.
    expect(html).toContain('⟨U+202E⟩');
    expect(html).not.toContain('\u202E');
    expect(html.indexOf('data-permissions-behavior="allow"')).toBeLessThan(
      html.indexOf('data-permissions-behavior="ask"'),
    );
    expect(html).toContain('data-where="managed"');
    expect(html).toContain('data-where="session"');
    // The only button is Refresh: nothing here changes a rule.
    expect(html.match(/<button/gu)?.length).toBe(1);
    expect(html).toContain('data-permissions-refresh');
  });

  it('a filter from a card shows the matching rules only', async () => {
    const html = await tab(RULES, 'git push');
    expect(html).toContain('Bash(git push:*)');
    expect(html).not.toContain('Bash(npm test:*)');
    expect(html).toContain('1 of 9 rules match');
    expect(html).toContain('None match the filter');
  });
});

describe('cards (W3-07)', () => {
  const NOW = 1_800_000_000_000;
  const entry = (request: InteractionRequest, extra: Partial<CardEntry> = {}): CardEntry => ({
    request,
    status: 'open',
    answeredWith: null,
    error: null,
    ...extra,
  });
  const html = (e: CardEntry) =>
    render(SlotHarness, { props: { component: InteractionCard, props: { entry: e } } }).body.replace(
      /<!--[^>]*-->/g,
      '',
    );

  it('a permission card links to the rules, an elicitation does not', () => {
    const perm = html(entry(permissionCard('s1', NOW)));
    expect(perm).toContain('data-card-view-rules');
    expect(perm).toContain('View rules…');
    expect(perm).not.toContain('Edit rules');
    expect(html(entry(elicitationUrlCard('s1', NOW)))).not.toContain('data-card-view-rules');
  });

  it('shows the server’s display copy and the form in the server’s order', () => {
    const url = elicitationUrlCard('s1', NOW);
    const p = elicitationPayload(url);
    expect(p).toMatchObject({
      route: 'elicitation',
      displayTitle: 'Connect your tracker account',
      displayName: 'Issue Tracker',
      elicitationId: 'mr-elicit-url-elicitation',
    });
    expect(cardHeadline(url)).toBe('Connect your tracker account');
    const out = html(entry(url));
    expect(out).toContain('Connect your tracker account');
    expect(out).toContain('data-elicitation-description');
    const form = elicitationFormCard('s1', NOW);
    expect(formModel(form.form).fields.map((f) => f.key)).toEqual(['area', 'severity', 'title']);
    expect(formModel(form.form, elicitationPayload(form).propertyOrder).fields.map((f) => f.key)).toEqual([
      'title',
      'severity',
      'area',
    ]);
    const shown = html(entry(form));
    expect(shown.indexOf('Title')).toBeLessThan(shown.indexOf('Severity'));
    expect(shown.indexOf('Severity')).toBeLessThan(shown.indexOf('Area'));
    // A hook-route card keeps its own shape.
    expect(elicitationPayload({ title: 'srv', payload: { mcpServerName: 'srv' } }).route).toBe('hook');
  });

  it('an answered URL request waits for its server, then says it confirmed; completed closes', () => {
    const session = new LiveSession('s-elicit');
    sessions.live.set(session.id, session);
    const url = elicitationUrlCard(session.id, NOW);
    const answered = entry(url, { status: 'answered', answeredWith: 'open-url' });
    expect(html(answered)).toContain('Waiting for Issue Tracker to confirm');
    const raw: SessionEvent = {
      seq: 1,
      ts: 1,
      sessionId: session.id,
      turnId: null,
      itemId: null,
      kind: { type: 'other', value: 'elicitationCompleted' } as SessionEvent['kind'],
      payload: { mcpServerName: 'issue-tracker', elicitationId: 'mr-elicit-url-elicitation' },
      source: 'app',
      raw: null,
    };
    const ev = chatEvent(raw);
    expect(ev).toMatchObject({ type: 'elicitationCompleted', elicitationId: 'mr-elicit-url-elicitation' });
    if (ev) sessions.cards.onEvent(session, ev);
    expect(session.parts.cards.completed.has('mr-elicit-url-elicitation')).toBe(true);
    expect(html(answered)).toContain('Issue Tracker confirmed');
    expect(html(entry(url, { status: 'completed' }))).toContain('Completed in your browser');
    // An open card the server confirmed closes as `completed`.
    const open = elicitationUrlCard(session.id, NOW, 'mr-open');
    sessions.cards.onEvent(session, { seq: 2, ts: 2, itemId: null, type: 'cardOpened', request: open });
    sessions.cards.onEvent(session, {
      seq: 3,
      ts: 3,
      itemId: null,
      type: 'cardClosed',
      requestId: open.id,
      reason: 'completed',
    });
    expect(session.cards.find((c) => c.request.id === open.id)?.status).toBe('completed');
    sessions.live.delete(session.id);
  });
});
