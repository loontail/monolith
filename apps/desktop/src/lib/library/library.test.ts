// W4-06 Accept lines on the UI side (docs/design/extensions.md "Library"): nothing runs before a
// click, a declared command needs its own click with its hash, the adopted default login asks
// once more, a managed policy leaves nothing to click, secrets do not outlive the save, and
// opening the MCP servers tab starts nothing.

import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CatalogTab from '$lib/components/extensions/library/CatalogTab.svelte';
import MarketplacesTab from '$lib/components/extensions/library/MarketplacesTab.svelte';
import PluginsTab from '$lib/components/extensions/library/PluginsTab.svelte';
import ServersTab from '$lib/components/extensions/library/ServersTab.svelte';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { library } from '$lib/stores';
import type { Component } from 'svelte';
import {
  applyOutcome,
  changedValues,
  commandLine,
  countLabel,
  enabledBy,
  LIBRARY_TABS,
  LISTS_OFFLINE_VERIFIED,
  outsideChanges,
  ownIds,
  readOnlyPlugin,
  searchCatalog,
} from './model';
import {
  ipcLibraryPort,
  useLibraryPort,
  type CatalogEntry,
  type LibraryAction,
  type LibraryLists,
  type LibraryMarketplace,
  type LibraryOpen,
  type LibraryOutcome,
  type LibraryPlugin,
  type LibraryPort,
} from './port';
import { READ_MS } from '$lib/gate.svelte';
import { LibraryStore } from './store.svelte';

/** The library components' sources, for the scans below. */
const SOURCES = import.meta.glob<string>('../components/extensions/library/*.svelte', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const sourceOf = (name: string): string => SOURCES[`../components/extensions/library/${name}.svelte`] ?? '';

const user = { isTrusted: true };
const script = { isTrusted: false };
const ok = <T>(data: T) => ({ status: 'ok' as const, data });
function present<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('missing');
  return value;
}
const SHA = 'a'.repeat(64);
/** A component in the app's providers (tooltips), rendered on the server. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const html = (component: Component<any>, props: Record<string, unknown> = {}) =>
  render(SlotHarness, { props: { component, props } }).body;

const plugin = (over: Partial<LibraryPlugin> = {}): LibraryPlugin => ({
  id: 'formatter@acme-tools',
  name: 'formatter',
  origin: 'acme-tools',
  scope: 'user',
  version: '2.3.0',
  enabled: true,
  errors: [],
  errorCount: 0,
  noteCount: 0,
  hasUserConfig: false,
  projectEnabled: null,
  installedAt: null,
  lastUpdated: null,
  mcpServers: [],
  ...over,
});
const entry = (over: Partial<CatalogEntry> = {}): CatalogEntry => ({
  pluginId: 'lint-rules@acme-tools',
  name: 'lint-rules',
  marketplace: 'acme-tools',
  description: 'Shared lint rules.',
  version: '0.9.0',
  installCount: null,
  sourceKind: 'path',
  deprecated: false,
  ...over,
});
const market = (over: Partial<LibraryMarketplace> = {}): LibraryMarketplace => ({
  name: 'acme-tools',
  source: 'github',
  location: 'acme/tools',
  gitRef: null,
  tier: 'thirdParty',
  autoUpdate: false,
  autoUpdateFrom: 'default',
  ...over,
});
const lists = (over: Partial<LibraryLists> = {}): LibraryLists => ({
  asOf: 1,
  installed: [plugin()],
  available: [entry()],
  marketplaces: [market()],
  problems: [],
  ...over,
});
const outcome = (over: Partial<LibraryOutcome> = {}): LibraryOutcome => ({
  ok: true,
  action: 'install',
  outcome: 'ok',
  message: 'Done.',
  failureCode: null,
  pluginId: null,
  scope: null,
  marketplace: null,
  shownCommand: null,
  unsetOptionCount: null,
  alreadyInGoalState: false,
  keptData: null,
  savedKept: null,
  commandFailed: false,
  uninstalled: [],
  exitCode: 0,
  at: 1,
  ...over,
});
const opened = (over: Partial<LibraryOpen> = {}): LibraryOpen => ({
  files: { at: 1, files: [], hooks: [], switches: [], unreadable: [], truncated: false },
  ownSetup: false,
  officialOffer: true,
  listsOnOpen: false,
  ...over,
});
const shown = (over = {}) => ({
  command: 'npx -y @acme/build@1.4.2',
  sha256: SHA,
  pluginId: 'deploy-helper@acme-tools',
  marketplace: 'acme-tools',
  kind: 'command',
  matched: null,
  hiddenCharacters: false,
  truncated: false,
  ...over,
});

function fakePort(over: { ownSetup?: boolean; policyLocked?: boolean; open?: Partial<LibraryOpen> } = {}) {
  return {
    available: true,
    open: vi.fn<LibraryPort['open']>(async () =>
      ok(opened({ ownSetup: over.ownSetup ?? false, ...over.open })),
    ),
    lists: vi.fn<LibraryPort['lists']>(async () => ok(lists())),
    preview: vi.fn<LibraryPort['preview']>(async (_p, project, action) =>
      ok({
        program: 'claude',
        args: [
          'plugin',
          action.kind,
          ...('acceptSha256' in action && action.acceptSha256
            ? ['--accept-command', action.acceptSha256]
            : []),
        ],
        folder: project ? 'project' : 'account',
        folderPath: project ? 'C:\\p' : null,
        writes: ['userSettings'],
        ownSetup: over.ownSetup ?? false,
        policyLocked: over.policyLocked ?? false,
        network: true,
      }),
    ),
    run: vi.fn<LibraryPort['run']>(async () => ok(outcome())),
    options: vi.fn<LibraryPort['options']>(async (_p, _j, id) =>
      ok({
        pluginId: id,
        options: [
          {
            key: 'api_token',
            title: 'API token',
            description: null,
            kind: 'string',
            sensitive: true,
            required: true,
            configured: false,
            value: null,
            choices: [],
          },
        ],
      }),
    ),
    saveOptions: vi.fn<LibraryPort['saveOptions']>(async () =>
      ok({ ok: true, saved: ['api_token'], unconfigured: [], refusedOption: null, message: '' }),
    ),
    dismissOfficial: vi.fn<LibraryPort['dismissOfficial']>(async () => ok(null)),
    reloadChats: vi.fn<LibraryPort['reloadChats']>(async () => ok({ reloaded: 1, held: 1, failed: 0 })),
    mcpList: vi.fn<LibraryPort['mcpList']>(async () => ok({ text: 'docs: ok', asOf: 1 })),
    mcpProbe: vi.fn<LibraryPort['mcpProbe']>(async () => ok({ servers: [], pending: false, asOf: 1 })),
  };
}
type Fake = ReturnType<typeof fakePort>;

/** A clock on which every look is a second later: each button was there to be read. */
function slow(): () => number {
  let t = 0;
  return () => (t += 1_000);
}

function store(port: Fake, chatRuns = false, now = slow()) {
  return new LibraryStore({ port: () => port, chatRuns: () => chatRuns, now });
}
/** Every call of the port that runs the CLI. */
const cliCalls = (p: Fake) =>
  [p.lists, p.run, p.options, p.saveOptions, p.reloadChats, p.mcpList, p.mcpProbe].reduce(
    (n, f) => n + f.mock.calls.length,
    0,
  );
const install = (over: Partial<Extract<LibraryAction, { kind: 'install' }>> = {}): LibraryAction => ({
  kind: 'install',
  id: 'deploy-helper@acme-tools',
  scope: 'user',
  acceptSha256: null,
  ...over,
});

afterEach(() => {
  library.close();
  useLibraryPort(ipcLibraryPort);
});

describe('a click sequence never answers the next question (D5)', () => {
  /** What stands where the dialog's button stands, pressed like the browser reports it. */
  function pressed(s: LibraryStore) {
    return (detail: number) => {
      const event = { isTrusted: true, detail };
      return s.flow?.phase === 'ownSetup' ? s.confirmOwnSetup(event) : s.confirm(event);
    };
  }

  // Counted as one gesture by the browser (detail 2), or (a slower one) as two single clicks.
  it.each([60, 250, 500, READ_MS - 1].flatMap((gap) => [2, 1].map((second) => ({ gap, second }))))(
    'a double-click $gap ms apart (detail $second) stops at the question',
    async ({ gap, second }) => {
      let now = 5_000;
      const port = fakePort({ ownSetup: true });
      const s = store(port, false, () => now);
      await s.show('default');
      await s.plan(install({ id: 'lint-rules@acme-tools' }));
      const press = pressed(s);
      // The dialog has just opened: the rest of the click that opened it runs nothing.
      await press(2);
      expect(s.flow?.phase).toBe('review');
      now += READ_MS;
      await press(1);
      now += gap;
      await press(second);
      expect(s.flow?.phase).toBe('ownSetup');
      expect(port.run).not.toHaveBeenCalled();
      // A third click of the same gesture, however late, is not an answer either.
      now += READ_MS;
      await press(3);
      expect(port.run).not.toHaveBeenCalled();
      await press(1);
      expect(port.run).toHaveBeenCalledTimes(1);
      expect(port.run).toHaveBeenLastCalledWith('default', null, expect.anything(), false, true);
    },
  );

  it('a double-click on “Change it” does not accept the command it then shows', async () => {
    let now = 5_000;
    const port = fakePort({ ownSetup: true });
    port.run.mockResolvedValue(ok(outcome({ ok: false, outcome: 'failed', shownCommand: shown() })));
    const s = store(port, false, () => now);
    await s.show('default');
    await s.plan(install());
    const press = pressed(s);
    now += READ_MS;
    await press(1);
    now += READ_MS;
    await press(1);
    expect(s.flow?.phase).toBe('shown');
    now += 200;
    await press(2);
    await press(1);
    expect(s.flow?.phase).toBe('shown');
    expect(port.run).toHaveBeenCalledTimes(1);
    // And accepting it asks once more, which a double-click does not answer.
    now += READ_MS;
    await press(1);
    now += 200;
    await press(2);
    expect(s.flow?.phase).toBe('ownSetup');
    expect(port.run).toHaveBeenCalledTimes(1);
  });

  it('a double-click on Save does not answer the question of a plugin’s options', async () => {
    let now = 5_000;
    const port = fakePort({ open: { ownSetup: true }, ownSetup: true });
    const s = store(port, false, () => now);
    await s.show('default');
    await s.openOptions('formatter@acme-tools', null, user);
    const save = (detail: number) => s.saveOptions({ api_token: 'x' }, { isTrusted: true, detail });
    await save(2);
    expect(s.options?.phase).toBe('form');
    now += READ_MS;
    await save(1);
    now += 250;
    await save(2);
    await save(1);
    expect(s.options?.phase).toBe('ownSetup');
    expect(port.saveOptions).not.toHaveBeenCalled();
    now += READ_MS;
    await save(1);
    expect(port.saveOptions).toHaveBeenCalledTimes(1);
  });

  it('every such button is disabled until it was there, and the focus starts on the safe one', () => {
    for (const name of ['ActionDialog', 'OptionsDialog']) {
      const source = sourceOf(name);
      expect(source, name).toContain('use:safeFocus={flow.phase}');
      expect(source.match(/data-safe/gu), name).toHaveLength(1);
    }
    const runs =
      /<Button(?:(?!<Button)[\s\S])*?onclick=\{\(e\) => void library\.(?:confirm|confirmOwnSetup|saveOptions)\(/gu;
    const buttons = ['ActionDialog', 'OptionsDialog'].flatMap((n) => sourceOf(n).match(runs) ?? []);
    expect(buttons).toHaveLength(5);
    for (const b of buttons) expect(b).toContain('!flow.gate.armed');
  });
});

describe('nothing runs before a click (C4, C12)', () => {
  it('opens the library and every tab without a CLI call', async () => {
    const port = fakePort();
    const s = store(port);
    await s.show('work', null);
    for (const tab of LIBRARY_TABS) {
      s.tab = tab.id;
      await s.show('work', null, tab.id);
    }
    await s.show('work', 'p1');
    expect(port.open).toHaveBeenCalled();
    expect(cliCalls(port)).toBe(0);
    expect(port.preview).not.toHaveBeenCalled();
    // The lists wait for V2 (the desktop pins that this mirrors the runtime's switch).
    expect(LISTS_OFFLINE_VERIFIED).toBe(false);
  });

  it('reads the lists on open and after a change only once V2 allows it', async () => {
    const off = fakePort();
    const a = store(off);
    await a.show('work');
    await a.plan(install());
    await a.confirm(user);
    expect(off.lists).not.toHaveBeenCalled();
    const on = fakePort({ open: { listsOnOpen: true } });
    const b = store(on);
    await b.show('work');
    expect(on.lists).toHaveBeenCalledTimes(1);
    await b.plan(install());
    await b.confirm(user);
    expect(on.lists).toHaveBeenCalledTimes(2);
    // The MCP servers stay a click even then.
    await b.show('work', null, 'servers');
    expect(on.mcpList).not.toHaveBeenCalled();
    expect(on.mcpProbe).not.toHaveBeenCalled();
  });

  it('runs nothing for a click a script made', async () => {
    const port = fakePort();
    const s = store(port);
    await s.show('work');
    await s.load(script);
    await s.openOptions('a@b', null, script);
    await s.reloadChats(script);
    await s.mcpList(script);
    await s.mcpProbe(script);
    await s.plan(install());
    await s.confirm(script);
    expect(cliCalls(port)).toBe(0);
    await s.load(user);
    expect(port.lists).toHaveBeenCalledTimes(1);
  });

  it('offers the official marketplace without contacting it, and once', async () => {
    const port = fakePort();
    useLibraryPort(port);
    await library.show('work');
    const offer = html(CatalogTab, { locked: false });
    expect(offer).toContain('data-official-offer');
    expect(cliCalls(port)).toBe(0);
    await library.dismissOfficial();
    expect(port.dismissOfficial).toHaveBeenCalledWith('work');
    expect(html(CatalogTab, { locked: false })).not.toContain('data-official-offer');
  });

  it('opening the MCP servers tab starts nothing', async () => {
    const port = fakePort();
    useLibraryPort(port);
    await library.show('work', null, 'servers');
    const tab = html(ServersTab);
    expect(tab).toContain('data-mcp-probe');
    expect(tab).toContain('data-mcp-list');
    expect(cliCalls(port)).toBe(0);
    // And nothing in the component could start something on its own.
    const source = sourceOf('ServersTab');
    expect(source).toContain('library.mcpProbe');
    expect(source).not.toMatch(/\$effect|onMount|setInterval|setTimeout/u);
    expect(source.match(/library\.mcp(Probe|List)\(/gu)).toEqual(['library.mcpProbe(', 'library.mcpList(']);
    for (const line of source.split('\n'))
      if (/library\.mcp(Probe|List)\(/u.test(line)) expect(line).toContain('onclick={(e) => void');
  });

  it('only a click calls the CLI from any library component', () => {
    const calls =
      /library\.(load|openOptions|confirm|confirmOwnSetup|saveOptions|reloadChats|mcpList|mcpProbe)\(/u;
    let seen = 0;
    for (const name of [
      'ActionDialog',
      'CatalogTab',
      'ListsBar',
      'MarketplacesTab',
      'OptionsDialog',
      'PluginsTab',
      'ServersTab',
    ]) {
      const lines = sourceOf(name).split('\n');
      expect(lines.length, name).toBeGreaterThan(10);
      lines.forEach((line, i) => {
        if (!calls.test(line)) return;
        seen += 1;
        // The call takes the DOM event: of an `onclick` on this line or just above it, or of a
        // named handler whose only use is an `onclick`.
        const where = `${name}:${i + 1}`;
        expect(line, where).toMatch(/\be\)/u);
        const above = lines.slice(Math.max(0, i - 6), i + 1);
        const handler = /function (\w+)\(e: MouseEvent\)/u.exec(above.join('\n'))?.[1];
        if (handler) {
          const uses = lines.filter((l) => l.includes(handler));
          expect(uses, where).toHaveLength(2);
          expect(uses[1], where).toContain(`onclick={${handler}}`);
        } else expect(above.slice(-4).join('\n'), where).toContain('onclick=');
      });
    }
    expect(seen).toBeGreaterThanOrEqual(8);
  });
});

describe('a command a marketplace declares', () => {
  it('needs a second click, which carries the hash that was shown', async () => {
    const port = fakePort();
    port.run.mockResolvedValueOnce(ok(outcome({ ok: false, shownCommand: shown() })));
    const s = store(port);
    await s.show('work');
    await s.plan(install());
    expect(s.flow?.phase).toBe('review');
    expect(commandLine(present(s.flow?.preview))).not.toContain('accept-command');
    await s.confirm(user);
    expect(s.flow?.phase).toBe('shown');
    expect(port.run).toHaveBeenCalledTimes(1);
    expect(port.run.mock.calls[0]?.[2]).toMatchObject({ acceptSha256: null });
    // What the next click runs is on screen before it can be clicked.
    expect(commandLine(present(s.flow?.preview))).toContain(`--accept-command ${SHA}`);
    await s.confirm(script);
    expect(port.run).toHaveBeenCalledTimes(1);
    await s.confirm(user);
    expect(port.run).toHaveBeenCalledTimes(2);
    expect(port.run.mock.calls[1]?.[2]).toMatchObject({ acceptSha256: SHA });
    expect(s.flow?.phase).toBe('done');
  });

  it('never accepts a command it could not show in full', async () => {
    const port = fakePort();
    port.run.mockResolvedValueOnce(ok(outcome({ ok: false, shownCommand: shown({ truncated: true }) })));
    const s = store(port);
    await s.show('work');
    await s.plan(install());
    await s.confirm(user);
    expect(s.flow?.phase).toBe('shown');
    await s.confirm(user);
    expect(port.run).toHaveBeenCalledTimes(1);
  });

  it('shows a command that changed again, with its new hash', async () => {
    const port = fakePort();
    const next = 'b'.repeat(64);
    port.run
      .mockResolvedValueOnce(ok(outcome({ ok: false, shownCommand: shown() })))
      .mockResolvedValueOnce(
        ok(outcome({ ok: false, shownCommand: shown({ sha256: next, matched: false }) })),
      );
    const s = store(port);
    await s.show('work');
    await s.plan(install());
    await s.confirm(user);
    await s.confirm(user);
    expect(s.flow?.phase).toBe('shown');
    expect(s.flow?.outcome?.shownCommand?.matched).toBe(false);
    await s.confirm(user);
    expect(port.run.mock.calls.map((c) => (c[2] as { acceptSha256: string | null }).acceptSha256)).toEqual([
      null,
      SHA,
      next,
    ]);
  });
});

describe('the adopted default login asks once more (D5)', () => {
  it.each<LibraryAction>([
    install(),
    { kind: 'uninstall', id: 'a@b', scope: 'user', keepData: false },
    { kind: 'enable', id: 'a@b', scope: 'user' },
    { kind: 'disable', id: 'a@b', scope: 'user' },
    { kind: 'marketplaceAdd', source: 'a/b' },
    { kind: 'marketplaceRemove', name: 'b' },
    { kind: 'marketplaceUpdate', name: 'b' },
  ])('before $kind', async (action) => {
    const port = fakePort({ ownSetup: true });
    const s = store(port);
    await s.show('default');
    await s.plan(action);
    await s.confirm(user);
    expect(s.flow?.phase).toBe('ownSetup');
    expect(port.run).not.toHaveBeenCalled();
    // The same button again, or a script, is not the answer.
    await s.confirm(user);
    await s.confirmOwnSetup(script);
    expect(port.run).not.toHaveBeenCalled();
    await s.confirmOwnSetup(user);
    expect(port.run).toHaveBeenCalledTimes(1);
    expect(port.run.mock.calls[0]?.[4]).toBe(true);
  });

  it('and again before the declared command runs', async () => {
    const port = fakePort({ ownSetup: true });
    port.run.mockResolvedValueOnce(ok(outcome({ ok: false, shownCommand: shown() })));
    const s = store(port);
    await s.show('default');
    await s.plan(install());
    await s.confirm(user);
    await s.confirmOwnSetup(user);
    expect(s.flow?.phase).toBe('shown');
    await s.confirm(user);
    expect(s.flow?.phase).toBe('ownSetup');
    expect(port.run).toHaveBeenCalledTimes(1);
    await s.confirmOwnSetup(user);
    expect(port.run).toHaveBeenCalledTimes(2);
  });

  it('never confirms it for a Monolith account', async () => {
    const port = fakePort();
    const s = store(port);
    await s.show('work');
    await s.plan(install());
    await s.confirm(user);
    expect(port.run.mock.calls[0]?.[4]).toBe(false);
  });
});

describe('a managed policy (C8)', () => {
  it('leaves nothing to click and runs nothing', async () => {
    const port = fakePort({ policyLocked: true });
    useLibraryPort(port);
    await library.show('work');
    await library.load(user);
    for (const [tab, action] of [
      [CatalogTab, 'data-install'],
      [PluginsTab, 'aria-label="Actions for'],
      [MarketplacesTab, 'aria-label="Actions for'],
    ] as const) {
      expect(html(tab, { locked: false })).toContain(action);
      expect(html(tab, { locked: true })).not.toContain(action);
    }
    expect(html(MarketplacesTab, { locked: true })).not.toContain('data-market-add');
    expect(html(CatalogTab, { locked: true })).not.toContain('data-official-offer');
    await library.plan(install());
    await library.confirm(user);
    expect(port.run).not.toHaveBeenCalled();
  });

  it('never offers to change the organization’s or synced plugins', () => {
    expect(readOnlyPlugin(plugin())).toBe(false);
    for (const scope of ['managed', 'synced', 'session', null])
      expect(readOnlyPlugin(plugin({ scope }))).toBe(true);
    expect(readOnlyPlugin(plugin({ origin: 'skills-dir' }))).toBe(true);
  });
});

describe('plugin options', () => {
  it('hands secrets over once and keeps nothing, whatever the answer', async () => {
    for (const answer of [
      ok({ ok: true, saved: ['api_token'], unconfigured: [], refusedOption: null, message: '' }),
      ok({ ok: false, saved: [], unconfigured: [], refusedOption: 'api_token', message: 'no' }),
      { status: 'error' as const, error: { kind: 'refused' as const, code: 'x', message: 'x' } },
    ]) {
      const port = fakePort();
      port.saveOptions.mockResolvedValueOnce(answer);
      const s = store(port);
      await s.show('work');
      await s.openOptions('formatter@acme-tools', null, user);
      present(s.options).typed = { api_token: 'fake-form-secret' };
      await s.saveOptions(
        changedValues(present(s.options?.options).options, present(s.options).typed),
        script,
      );
      expect(port.saveOptions).not.toHaveBeenCalled();
      await s.saveOptions(changedValues(present(s.options?.options).options, present(s.options).typed), user);
      expect(port.saveOptions).toHaveBeenCalledTimes(1);
      expect(port.saveOptions.mock.calls[0]?.[3]).toEqual({ api_token: 'fake-form-secret' });
      expect(s.options?.typed).toEqual({});
      expect(JSON.stringify(s.options?.options)).not.toContain('fake-form-secret');
    }
  });

  it('asks once more on the default login, and drops the form on close', async () => {
    const port = fakePort({ ownSetup: true });
    const s = store(port);
    await s.show('default');
    await s.openOptions('formatter@acme-tools', null, user);
    const flow = present(s.options);
    flow.typed = { api_token: 'fake-form-secret' };
    await s.saveOptions({ api_token: 'fake-form-secret' }, user);
    expect(flow.phase).toBe('ownSetup');
    expect(port.saveOptions).not.toHaveBeenCalled();
    s.closeOptions();
    expect(flow.typed).toEqual({});
    await s.openOptions('formatter@acme-tools', null, user);
    await s.saveOptions({ api_token: 'fake-form-secret' }, user);
    await s.saveOptions({ api_token: 'fake-form-secret' }, user);
    expect(port.saveOptions.mock.calls[0]?.[4]).toBe(true);
  });

  it('sends only what the user filled in or changed', () => {
    const options = [
      { key: 'token', sensitive: true, value: null },
      { key: 'url', sensitive: false, value: 'https://a' },
    ];
    expect(changedValues(options, {})).toEqual({});
    expect(changedValues(options, { token: '', url: 'https://a' })).toEqual({});
    expect(changedValues(options, { token: 'x', url: '' })).toEqual({ token: 'x', url: '' });
    expect(changedValues(options, { other: 'x' })).toEqual({});
  });
});

describe('the dialog', () => {
  it('runs what it shows: a scope change is previewed before it can run', async () => {
    const port = fakePort();
    const s = store(port);
    await s.show('work', 'p1');
    await s.plan(install(), null);
    let answer: (v: Awaited<ReturnType<LibraryPort['preview']>>) => void = () => {};
    port.preview.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const pending = s.replan(install({ scope: 'local' }), 'p1');
    await s.confirm(user);
    expect(port.run).not.toHaveBeenCalled();
    answer(
      ok({
        program: 'claude',
        args: ['x'],
        folder: 'project',
        folderPath: 'C:\\p',
        writes: [],
        ownSetup: false,
        policyLocked: false,
        network: true,
      }),
    );
    await pending;
    await s.confirm(user);
    expect(port.run.mock.calls[0]?.slice(1, 3)).toEqual(['p1', install({ scope: 'local' })]);
  });

  it('never closes or replaces a running change', async () => {
    const port = fakePort();
    let done: () => void = () => {};
    port.run.mockReturnValueOnce(new Promise((r) => (done = () => r(ok(outcome())))));
    const s = store(port);
    await s.show('work');
    await s.plan(install());
    const running = s.confirm(user);
    expect(s.flow?.phase).toBe('running');
    s.cancelFlow();
    await s.plan({ kind: 'marketplaceUpdate', name: 'x' });
    expect(s.flow?.action.kind).toBe('install');
    done();
    await running;
    expect(s.flow?.phase).toBe('done');
  });

  it('shows a refusal and leaves the lists alone', async () => {
    const port = fakePort();
    port.run.mockResolvedValueOnce(
      ok(outcome({ ok: false, failureCode: 'plugin_not_found', message: 'No.' })),
    );
    const s = store(port);
    await s.show('work');
    await s.load(user);
    const before = s.lists;
    await s.plan(install());
    await s.confirm(user);
    expect(s.flow?.phase).toBe('failed');
    expect(s.lists).toBe(before);
    expect(s.stale).toBe(false);
  });
});

describe('the lists', () => {
  it('follow a change made here without asking again, and say so', async () => {
    const port = fakePort();
    const s = store(port);
    await s.show('work');
    await s.load(user);
    await s.plan(install({ id: 'lint-rules@acme-tools' }));
    await s.confirm(user);
    expect(s.lists?.installed.map((p) => p.id)).toEqual(['formatter@acme-tools', 'lint-rules@acme-tools']);
    expect(s.lists?.available).toEqual([]);
    expect(s.stale).toBe(true);
    expect(port.lists).toHaveBeenCalledTimes(1);
  });

  it('apply each change', () => {
    const l = lists();
    const id = 'formatter@acme-tools';
    const run = (action: LibraryAction) => applyOutcome(l, action, outcome());
    expect(run({ kind: 'disable', id, scope: 'user' }).installed[0]?.enabled).toBe(false);
    expect(run({ kind: 'uninstall', id, scope: 'user', keepData: false }).installed).toEqual([]);
    expect(run({ kind: 'uninstall', id, scope: 'local', keepData: false }).installed).toHaveLength(1);
    const removed = run({ kind: 'marketplaceRemove', name: 'acme-tools' });
    expect([removed.installed, removed.available, removed.marketplaces]).toEqual([[], [], []]);
    expect(applyOutcome(l, { kind: 'disable', id, scope: 'user' }, outcome({ ok: false }))).toBe(l);
  });

  it('mark what changed outside Monolith, and whether a chat ran meanwhile', async () => {
    const port = fakePort();
    let runs = false;
    const s = new LibraryStore({ port: () => port, chatRuns: () => runs, now: slow() });
    await s.show('work');
    await s.load(user);
    expect(s.changes.size).toBe(0);
    runs = true;
    port.lists.mockResolvedValueOnce(
      ok(
        lists({
          installed: [plugin({ version: '2.4.0' }), plugin({ id: 'x@acme-tools', name: 'x' })],
          marketplaces: [market(), market({ name: 'other' })],
        }),
      ),
    );
    await s.load(user);
    expect([...s.changes]).toEqual([
      ['formatter@acme-tools', 'version'],
      ['x@acme-tools', 'added'],
      ['@other', 'added'],
    ]);
    expect(s.changedDuringChat).toBe(true);
    // What Monolith changed itself is not marked.
    const own = new Set(ownIds(install({ id: 'x@acme-tools' }), outcome()));
    expect(
      outsideChanges(lists(), lists({ installed: [plugin(), plugin({ id: 'x@acme-tools' })] }), own).size,
    ).toBe(0);
  });

  it('a part that failed is not read as removed plugins', async () => {
    const port = fakePort();
    const s = store(port);
    await s.show('work');
    await s.load(user);
    const failed = { part: 'plugins', code: 'failed', message: 'x' };
    port.lists.mockResolvedValueOnce(ok(lists({ installed: [], available: [], problems: [failed] })));
    await s.load(user);
    await s.load(user);
    expect(s.changes.size).toBe(0);
  });

  it('drop a late answer of another account', async () => {
    const port = fakePort();
    let answer: () => void = () => {};
    port.lists.mockReturnValueOnce(new Promise((r) => (answer = () => r(ok(lists())))));
    const s = store(port);
    await s.show('work');
    const pending = s.load(user);
    await s.show('personal');
    answer();
    await pending;
    expect(s.lists).toBeNull();
  });
});

describe('what the rows say', () => {
  it('search, hide deprecated, and put the most installed first', () => {
    const rows = [
      entry({ pluginId: 'a@m', name: 'a', installCount: 5 }),
      entry({ pluginId: 'b@m', name: 'b', installCount: 97_311, description: 'Commit helpers' }),
      entry({ pluginId: 'old@m', name: 'old', installCount: 900_000, deprecated: true }),
      entry({ pluginId: 'c@m', name: 'c' }),
    ];
    expect(searchCatalog(rows, '', false).map((r) => r.name)).toEqual(['b', 'a', 'c']);
    expect(searchCatalog(rows, '', true)[0]?.name).toBe('old');
    expect(searchCatalog(rows, 'COMMIT b', false).map((r) => r.name)).toEqual(['b']);
    expect([412, 97_311, 184_203, 999_499, 1_200_000].map(countLabel)).toEqual([
      '412',
      '97.3k',
      '184k',
      '999k',
      '1.2M',
    ]);
  });

  it('name the settings file that decides', () => {
    const s = (scope: string, value: string) => ({ scope, key: 'enabledPlugins', name: 'a@m', value });
    expect(enabledBy('a@m', [s('user', 'true'), s('local', 'false'), s('project', 'true')])).toEqual({
      scope: 'local',
      on: false,
    });
    expect(enabledBy('a@m', [])).toBeNull();
  });

  it('quote an argument with a blank only for reading', () => {
    expect(commandLine({ program: 'claude', args: ['plugin', 'C:\\My Market'] })).toBe(
      'claude plugin "C:\\\\My Market"',
    );
  });
});
