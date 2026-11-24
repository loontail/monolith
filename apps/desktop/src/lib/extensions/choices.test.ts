// W3-02b: per-chat extension choices in the UI (docs/design/extensions.md "Per-chat
// choices"). The plugin rows and their switches (a plugin locked by a policy fixture has no
// switch; the bridge never has one; a plugin is offered "on" only with an installed id), the
// skill states (not for plugin skills), the servers the chat turned off, agents under a
// rules-only policy, the "new in this chat" marks (rule 11), the events' parsers, the store's
// held-reload dialog (a held reload shows it; "Apply now" is a second click, without the
// hold) and the restart dialog, which carries the approvals sentence (L21).

import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatEvent, choicesOf, EMPTY_CHOICES, type ChatEvent, type ExtensionChoices } from '$lib/chat/events';
import dialogsSource from '$lib/components/extensions/ChoiceDialogs.svelte?raw';
import ExtensionsChip from '$lib/components/extensions/ExtensionsChip.svelte';
import ExtensionsTab from '$lib/components/extensions/ExtensionsTab.svelte';
import { en } from '$lib/i18n/en';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { ChoiceAnswer, InstalledPlugin, ReloadAnswer, Runtime } from '$lib/runtime';
import type { PolicyView, SessionEvent } from '$lib/runtime/types';
import { policy, sessions } from '$lib/stores';
import { ExtensionsStore } from '$lib/stores/extensions.svelte';
import type { SessionsContext } from '$lib/stores/sessionParts';
import { LiveSession } from '$lib/stores/sessions.svelte';
import {
  addedSince,
  agentRows,
  agentsSwitchable,
  choiceCount,
  loadedNames,
  marksOf,
  MCP_TOGGLE_LIVE,
  pluginChoiceRows,
  pluginToggle,
  problemCount,
  rowActions,
  serverRows,
  skillChange,
  skillSwitchable,
  styleOptions,
} from './model';

let seq = 0;
function ev(kind: string, payload: Record<string, Value> = {}): SessionEvent {
  seq += 1;
  const variants = ['vendorSessionStarted', 'mcpStatusChanged', 'sessionCatalogChanged', 'processStarted'];
  return {
    seq,
    ts: seq * 1000,
    sessionId: 's1',
    turnId: null,
    itemId: null,
    kind: variants.includes(kind) ? ({ type: kind } as SessionEvent['kind']) : { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
  };
}
const parse = (e: SessionEvent): ChatEvent => chatEvent(e) as ChatEvent;

const INIT: Record<string, Value> = {
  vendorSessionId: 'v1',
  model: 'claude-opus-5-5',
  tools: ['Read'],
  slashCommands: ['clear'],
  mcpServers: [
    { name: 'issues', status: 'connected', source: 'project' },
    { name: 'claude.ai Calendar', status: 'needs-auth', source: 'claudeai' },
  ],
  loadedPlugins: [
    { name: 'issue-kit', own: false, path: 'C:\\Users\\<user>\\p\\issue-kit' },
    { name: 'ship', own: false, path: 'C:\\Users\\<user>\\p\\ship' },
    { name: 'monolith-bridge', own: true },
  ],
  pluginErrors: [],
  skills: ['release-notes', 'triage', 'issue-kit:triage-plus'],
  agents: ['Explore', 'reviewer'],
  terminalSlashCommands: [],
  outputStyle: 'default',
  fastModeState: 'off',
};

const INSTALLED: InstalledPlugin[] = [
  { id: 'issue-kit@market', name: 'issue-kit', scope: 'user', version: '1.2.0', enabled: true, errors: 0 },
  { id: 'ship@market', name: 'ship', scope: 'user', version: '0.9.0', enabled: true, errors: 0 },
  { id: 'lint-kit@market', name: 'lint-kit', scope: 'user', version: '2.0.1', enabled: false, errors: 0 },
];

function chat(events: SessionEvent[], running = true): LiveSession {
  const s = new LiveSession('s1', (run) => run());
  s.running = running;
  s.state = running ? 'idle' : 'exited';
  for (const e of events) {
    const c = parse(e);
    if (c.type === 'init')
      s.init = {
        model: c.model,
        permissionMode: c.permissionMode,
        cwd: c.cwd,
        commands: [],
        tools: c.tools,
        mcpServers: c.mcpServers,
        effort: null,
      };
    sessions.extensions.onEvent(s, c);
    s.timeline.apply([c]);
  }
  return s;
}

const choices = (c: Partial<ExtensionChoices>): ExtensionChoices => ({ ...EMPTY_CHOICES, ...c });

const view = (effects: string[]): PolicyView => ({
  profileId: 'p1',
  projectId: null,
  keys: effects.map((effect) => ({
    key: effect,
    source: { kind: 'managedFile', location: 'x' },
    effect,
  })) as PolicyView['keys'],
  notes: [],
  mayApplyUnknown: false,
});

afterEach(() => vi.restoreAllMocks());

describe('plugin switches', () => {
  it('a plugin has a switch only with an installed id; the bridge never has one', () => {
    const s = chat([ev('vendorSessionStarted', INIT)]);
    const loaded = s.parts.extensions.loaded;
    const none = marksOf(null);
    // Before the installed list came: no id, no switch.
    expect(pluginChoiceRows(loaded, null, EMPTY_CHOICES, none).every((r) => !r.switchable)).toBe(true);
    const rows = pluginChoiceRows(loaded, INSTALLED, EMPTY_CHOICES, none);
    expect(rows.map((r) => [r.name, r.id, r.on, r.switchable])).toEqual([
      ['issue-kit', 'issue-kit@market', true, true],
      ['ship', 'ship@market', true, true],
      ['lint-kit', 'lint-kit@market', false, true],
      ['monolith-bridge', null, true, false],
    ]);
    // Off: an entry; on again: the entry goes (it matches the account's settings).
    const issueKit = rows[0];
    expect(issueKit && pluginToggle(issueKit)).toEqual({ kind: 'plugin', id: 'issue-kit@market', on: false });
    const off = pluginChoiceRows(
      loaded,
      INSTALLED,
      choices({ plugins: { 'issue-kit@market': false } }),
      none,
    )[0];
    expect(off?.on).toBe(false);
    expect(off && pluginToggle(off)).toEqual({ kind: 'plugin', id: 'issue-kit@market', on: null });
    // An installed plugin that is off in the settings: turning it on is an entry.
    const lint = rows.find((r) => r.name === 'lint-kit');
    expect(lint && pluginToggle(lint)).toEqual({ kind: 'plugin', id: 'lint-kit@market', on: true });
  });

  it('a plugin the chat turned off stays listed after it is no longer loaded', () => {
    const loaded = chat([ev('vendorSessionStarted', { ...INIT, loadedPlugins: [] })]).parts.extensions.loaded;
    const rows = pluginChoiceRows(
      loaded,
      null,
      choices({ plugins: { 'ship@market': false } }),
      marksOf(null),
    );
    expect(rows.map((r) => [r.name, r.id, r.on, r.chosen, r.switchable])).toEqual([
      ['ship', 'ship@market', false, false, true],
    ]);
  });

  it('Accept: a plugin locked by a policy fixture has no switch (and neither has a skill)', () => {
    const marks = marksOf(view(['extensionsReadOnly']));
    const s = chat([ev('vendorSessionStarted', INIT)]);
    s.parts.extensions.installed = INSTALLED;
    expect(
      pluginChoiceRows(s.parts.extensions.loaded, INSTALLED, EMPTY_CHOICES, marks).some((r) => r.switchable),
    ).toBe(false);
    expect(skillSwitchable('triage', marks)).toBe(false);
    vi.spyOn(policy, 'view').mockReturnValue(view(['extensionsReadOnly']));
    const html = render(ExtensionsTab, { props: { session: s, cwd: null } }).body;
    const pluginList = html.slice(
      html.indexOf('data-plugins'),
      html.indexOf('data-extensions-group="skills"'),
    );
    expect(pluginList).not.toContain('data-choice-switch');
    expect(html).not.toContain('data-skill-select');
    expect(html).toContain('Your organization manages plugins and skills.');
    // Without the policy the same chat offers the switches.
    vi.spyOn(policy, 'view').mockReturnValue(null);
    const open = render(ExtensionsTab, { props: { session: s, cwd: null } }).body;
    expect(open).toContain('data-choice-switch="issue-kit@market"');
    expect(open).not.toContain('data-choice-switch="monolith-bridge');
    expect(open).toContain('data-skill-select="triage"');
  });
});

describe('skills, servers, agents and the style', () => {
  it('skill states apply to the chat’s own skills, not to plugin or account skills', () => {
    const marks = marksOf(null);
    expect(skillSwitchable('triage', marks)).toBe(true);
    expect(skillSwitchable('issue-kit:triage-plus', marks)).toBe(false);
    expect(skillSwitchable('anthropic-skills:pdf', marks)).toBe(false);
    expect(skillChange('triage', 'off')).toEqual({ kind: 'skill', name: 'triage', state: 'off' });
    expect(skillChange('triage', 'on')).toEqual({ kind: 'skill', name: 'triage', state: null });
    const s = chat([ev('vendorSessionStarted', { ...INIT, skills: ['release-notes'] })]);
    sessions.extensions.onEvent(
      s,
      parse(
        ev('extensionChoicesChanged', {
          kind: 'skill',
          name: 'triage',
          applied: 'now',
          pending: false,
          choices: { skills: { triage: 'off' } },
        }),
      ),
    );
    // An off skill is not in init's list any more, but its row stays to turn it on again.
    const html = render(ExtensionsTab, { props: { session: s, cwd: null } }).body;
    expect(html).toContain('data-skill="triage" data-skill-state="off"');
  });

  it('a server the chat turned off reads so, also when Claude Code no longer reports it', () => {
    const part = { initAt: 1, servers: null, serversAt: null };
    const c = choices({ serversOff: { docs: false, issues: true } });
    const rows = serverRows([{ name: 'issues', status: 'connected', source: 'project' }], part, c);
    expect(rows.map((r) => [r.name, r.status, r.offInChat])).toEqual([
      ['issues', 'connected', true],
      ['docs', 'disabled', true],
    ]);
    const docs = rows[1];
    if (!docs) throw new Error('no row');
    // Not live (no status answer): with MCP_TOGGLE_LIVE the row can still be turned on.
    expect(MCP_TOGGLE_LIVE).toBe(true);
    expect(rowActions(docs, marksOf(null), true).turnOn).toBe(true);
    expect(rowActions(docs, marksOf(null), true).signIn).toBe(false);
    // A failed server the chat turned off is no problem for the chip.
    const failed = serverRows(
      [{ name: 'broken', status: 'failed', source: 'local' }],
      part,
      choices({ serversOff: { broken: false } }),
    );
    expect(problemCount(failed, null)).toBe(0);
  });

  it('agents keep their off rows and lose their switches under a rules-only policy', () => {
    expect(agentRows(['Explore'], choices({ agentsOff: ['reviewer'] }))).toEqual([
      { name: 'Explore', off: false },
      { name: 'reviewer', off: true },
    ]);
    expect(agentsSwitchable(marksOf(null))).toBe(true);
    expect(agentsSwitchable(marksOf(view(['noRememberRules'])))).toBe(false);
    expect(styleOptions(['default', 'Explanatory'], 'default', 'issue-kit:Terse')).toEqual([
      'default',
      'Explanatory',
      'issue-kit:Terse',
    ]);
  });

  it('marks what appeared while the chat ran, unless the chat’s own choice explains it (rule 11)', () => {
    const base = loadedNames(
      {
        plugins: [],
        pluginErrors: [],
        skills: ['a'],
        agents: ['Explore'],
        terminalCommands: [],
        outputStyle: null,
        fastModeState: null,
      },
      [{ name: 'issues', status: 'connected', source: 'project' }],
    );
    const now = {
      plugins: ['lint-kit', 'sneaky'],
      skills: ['a', 'lint-kit:lint', 'b'],
      agents: ['Explore'],
      servers: ['issues', 'new-server'],
    };
    const added = addedSince(base, now, choices({ plugins: { 'lint-kit@market': true } }));
    expect([...added].sort()).toEqual(['plugins:sneaky', 'servers:new-server', 'skills:b']);
    expect(addedSince(null, now, EMPTY_CHOICES).size).toBe(0);
  });
});

describe('the events and the chip', () => {
  it('parses the choices and the reloads, dropping what the runtime never sends', () => {
    expect(
      choicesOf({
        plugins: { 'a@m': false, 'b@m': 'yes' },
        skills: { x: 'off', y: 'hidden' },
        serversOff: { s: true },
        connectorsOff: true,
        agentsOff: ['reviewer', 7],
        outputStyle: 'Explanatory',
      }),
    ).toEqual({
      plugins: { 'a@m': false },
      skills: { x: 'off' },
      serversOff: { s: true },
      connectorsOff: true,
      agentsOff: ['reviewer'],
      outputStyle: 'Explanatory',
    });
    const e = parse(
      ev('extensionChoicesChanged', {
        kind: 'agent',
        name: 'reviewer',
        applied: 'nextStart',
        pending: true,
        choices: { agentsOff: ['reviewer'] },
      }),
    );
    expect(e).toMatchObject({ type: 'extensionChoices', applied: 'nextStart', pending: true, kind: 'agent' });
    const r = parse(
      ev('extensionsReloaded', {
        what: 'outputStyles',
        held: false,
        outputStyle: 'default',
        availableOutputStyles: ['default', 'Learning'],
      }),
    );
    expect(r).toMatchObject({
      type: 'extensionsReloaded',
      what: 'outputStyles',
      outputStyles: ['default', 'Learning'],
    });
  });

  it('the chip counts the chat’s choices when nothing failed, and a launch clears pending', () => {
    const s = chat([
      ev('vendorSessionStarted', { ...INIT, mcpServers: [{ name: 'issues', status: 'connected' }] }),
      ev('extensionChoicesChanged', {
        kind: 'agent',
        name: 'reviewer',
        applied: 'nextStart',
        pending: true,
        choices: { agentsOff: ['reviewer'], outputStyle: 'Explanatory' },
      }),
    ]);
    expect(choiceCount(s.parts.extensions.choices)).toBe(2);
    expect(s.parts.extensions.pending).toBe(true);
    const html = render(ExtensionsChip, { props: { session: s, compact: false } }).body;
    expect(html).toContain('data-extensions-chip-kind="choices"');
    expect(html).toContain('2 choices for this chat');
    const tab = render(ExtensionsTab, { props: { session: s, cwd: null } }).body;
    expect(tab).toContain('data-choices-pending');
    expect(tab).toContain('Some choices apply when this chat starts next.');
    sessions.extensions.onEvent(s, parse(ev('processStarted', { pid: 1 })));
    expect(s.parts.extensions.pending).toBe(false);
  });
});

describe('the held reload and the restart', () => {
  function fakeRuntime(answers: { choose?: ChoiceAnswer; reload?: ReloadAnswer[] }): {
    store: ExtensionsStore;
    reloads: { what: string; hold: boolean }[];
    restarts: number;
  } {
    const reloads: { what: string; hold: boolean }[] = [];
    const state = { restarts: 0 };
    const queue = [...(answers.reload ?? [])];
    const rt: Runtime = {
      ...notConnected,
      available: true,
      extensions: {
        ...notConnected.extensions,
        choose: async () => ({ status: 'ok', data: answers.choose as ChoiceAnswer }),
        reload: async (_id, what, hold) => {
          reloads.push({ what, hold });
          return { status: 'ok', data: queue.shift() ?? { held: false, cacheImpact: null, errorCount: 0 } };
        },
        restart: async () => {
          state.restarts += 1;
          return { status: 'ok', data: null };
        },
      },
    };
    return {
      store: new ExtensionsStore({ rt: () => rt } as unknown as SessionsContext),
      reloads,
      get restarts() {
        return state.restarts;
      },
    };
  }

  it('Accept: a held reload shows the dialog; "Apply now" reloads without the hold; "At the next start" writes nothing', async () => {
    const impact = { serversAdded: [], serversRemoved: ['plugin:issue-kit:tracker'], lspToolChange: null };
    const f = fakeRuntime({
      choose: {
        applied: 'held',
        choices: choices({ plugins: { 'issue-kit@market': false } }),
        pending: true,
        cacheImpact: impact,
        skipped: [],
        mcp: null,
      },
    });
    const s = chat([ev('vendorSessionStarted', INIT)]);
    await f.store.choose(s, { kind: 'plugin', id: 'issue-kit@market', on: false });
    expect(s.parts.extensions.held).toEqual(impact);
    expect(f.reloads, 'nothing more until the user picks').toEqual([]);
    // The dialog opens on `held` and says what the reload changes (ChoiceDialogs.svelte).
    expect(dialogsSource).toContain('open={held !== null}');
    expect(dialogsSource).toContain("t('extensions.held.removed'");
    expect(en['extensions.held.title']).toBe('Reload plugins now?');
    expect(en['extensions.held.now']).toBe(
      'Apply now: the next message re-reads the conversation without cache',
    );
    expect(en['extensions.held.later']).toBe('At the next start');
    expect(dialogsSource).toContain("t('extensions.held.now')");
    expect(dialogsSource).toContain("t('extensions.held.later')");
    // "At the next start": the dialog closes, nothing is sent.
    await f.store.answerHeld(s, false);
    expect(s.parts.extensions.held).toBeNull();
    expect(f.reloads).toEqual([]);
    // Held again, then "Apply now": one reload, without the hold.
    s.parts.extensions.held = impact;
    await f.store.answerHeld(s, true);
    expect(f.reloads).toEqual([{ what: 'plugins', hold: false }]);
    expect(s.parts.extensions.held).toBeNull();
    // The Reload button asks with the hold first.
    await f.store.reload(s, 'plugins');
    expect(f.reloads.at(-1)).toEqual({ what: 'plugins', hold: true });
  });

  it('Accept: the Apply-now restart dialog carries the approvals sentence and restarts only on its click', async () => {
    expect(en['extensions.restart.approvals']).toBe('Approvals you gave in this chat will be asked again.');
    const f = fakeRuntime({});
    const s = chat([ev('vendorSessionStarted', INIT)]);
    s.parts.extensions.pending = true;
    s.parts.extensions.restartAsk = true;
    // The restart dialog shows the sentence beside its two buttons (ChoiceDialogs.svelte).
    expect(dialogsSource).toContain('open={part.restartAsk}');
    expect(dialogsSource).toContain("t('extensions.restart.approvals')");
    expect(dialogsSource).toContain("t('extensions.restart.now')");
    expect(dialogsSource).toContain("t('extensions.restart.later')");
    expect(en['extensions.restart.title']).toBe('Restart this chat now?');
    expect(f.restarts, 'opening the dialog restarts nothing').toBe(0);
    await f.store.restart(s);
    expect(f.restarts).toBe(1);
    expect(s.parts.extensions.restartAsk).toBe(false);
    expect(s.parts.extensions.pending).toBe(false);
  });
});
