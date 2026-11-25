// W4-07 Accept lines on the UI side (docs/design/extensions.md "MCP servers and registries"): no
// registry is asked before its switch and a click, nothing runs without a click on what was
// shown, typed values do not outlive the run or the dialog, project scope asks for the share, and
// the adopted default login asks once more.

import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ServersTab from '$lib/components/extensions/library/ServersTab.svelte';
import PlanView from '$lib/components/extensions/library/mcp/PlanView.svelte';
import RegistryBrowser from '$lib/components/extensions/library/mcp/RegistryBrowser.svelte';
import type { McpServerView } from '$lib/chat/events/extensions';
import { en } from '$lib/i18n/en';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { library } from '$lib/stores';
import type { Component } from 'svelte';
import { READ_MS } from '$lib/gate.svelte';
import { McpLibrary } from './mcp.svelte';
import {
  blockKey,
  clashes,
  emptyForm,
  errorKey,
  firstOption,
  inputsFor,
  kindKey,
  manualServer,
  missingInputs,
  noteKey,
  ownScope,
  reasonKey,
  serverActions,
  startingInputs,
  stateKey,
  wiped,
  type KnownServer,
} from './mcpModel';
import {
  ipcMcpPort,
  useMcpPort,
  type McpLoginEvent,
  type McpOutcome,
  type McpPlan,
  type McpPort,
  type McpRegistry,
  type RegistryEntry,
  type RegistryInput,
  type RegistryOption,
  type RegistryPage,
} from './mcpPort';
import { ipcLibraryPort, notConnectedLibrary, useLibraryPort, type LibraryPort } from './port';

const SECRET = 'fake-ui-secret-77aa';
const SOURCES = import.meta.glob<string>('../components/extensions/library/mcp/*.svelte', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const user = { isTrusted: true };
const script = { isTrusted: false };
const ok = <T>(data: T) => ({ status: 'ok' as const, data });
const refuse = (code: string) => ({
  status: 'error' as const,
  error: { kind: 'refused' as const, code, message: `refused: ${code}` },
});
function present<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('missing');
  return value;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const html = (component: Component<any>, props: Record<string, unknown> = {}) =>
  render(SlotHarness, { props: { component, props } }).body;

const input = (id: string, over: Partial<RegistryInput> = {}): RegistryInput => ({
  id,
  label: id,
  place: 'env',
  description: null,
  required: false,
  secret: false,
  default: null,
  placeholder: null,
  choices: [],
  format: 'string',
  repeated: false,
  ...over,
});
const option = (over: Partial<RegistryOption> = {}): RegistryOption => ({
  id: 'package:0',
  kind: 'npm',
  target: '@example/weather-mcp',
  version: '1.4.2',
  installable: true,
  reason: null,
  inputs: [
    input('env:API_KEY', { required: true, secret: true, default: 'never-used' }),
    input('arg:0', { default: 'metric' }),
  ],
  ...over,
});
const entry = (over: Partial<RegistryEntry> = {}): RegistryEntry => ({
  name: 'io.example/weather',
  title: 'Weather',
  description: 'Forecasts.',
  version: '1.4.2',
  status: 'active',
  publishedAt: null,
  repositoryUrl: null,
  websiteUrl: null,
  suggestedName: 'weather',
  options: [option()],
  ...over,
});
const registries = (on: boolean): McpRegistry[] => [
  { id: 'official', name: 'MCP Registry', url: 'https://registry.example.invalid', on, custom: false },
  { id: 'github', name: 'GitHub MCP Registry', url: 'https://api.example.invalid', on: false, custom: false },
];
const page = (over: Partial<RegistryPage> = {}): RegistryPage => ({
  registryId: 'official',
  query: '',
  entries: [entry()],
  nextCursor: 'page-2',
  asOf: 1,
  cached: false,
  skipped: 0,
  ...over,
});
const plan = (over: Partial<McpPlan> = {}): McpPlan => ({
  commands: [{ program: 'claude', args: ['mcp', 'add-json', 'weather', '-', '--scope', 'user'] }],
  stdin: '{"env":{"API_KEY":"•••"}}',
  childEnv: [],
  folder: 'account',
  folderPath: null,
  writes: ['claudeJson'],
  runs: { kind: 'program', words: ['npx', '-y', '@example/weather-mcp@1.4.2'], url: null, downloads: 'npm' },
  fields: [{ place: 'env', name: 'API_KEY', secret: true, reference: false }],
  notes: ['downloads'],
  blocked: null,
  policyUnknown: false,
  clashes: [],
  ownSetup: false,
  ...over,
});
const outcome = (over: Partial<McpOutcome> = {}): McpOutcome => ({
  ok: true,
  state: 'added',
  message: 'Added stdio MCP server weather to user config',
  signedOut: null,
  exitCode: 0,
  at: 1,
  ...over,
});

function fakePort(over: { on?: boolean; plan?: Partial<McpPlan>; outcome?: Partial<McpOutcome> } = {}) {
  let list = registries(over.on ?? false);
  let onEvent: ((e: McpLoginEvent) => void) | null = null;
  const cancel = vi.fn(() => onEvent?.({ type: 'exited', exitCode: null }));
  const port = {
    available: true,
    registries: vi.fn<McpPort['registries']>(async () => ok(list)),
    setRegistry: vi.fn<McpPort['setRegistry']>(async (id, on) => {
      list = list.map((r) => (r.id === id ? { ...r, on } : r));
      return ok(list);
    }),
    addRegistry: vi.fn<McpPort['addRegistry']>(async () => ok(list)),
    removeRegistry: vi.fn<McpPort['removeRegistry']>(async () => ok(list)),
    search: vi.fn<McpPort['search']>(async (_id, query, cursor) =>
      ok(
        page(
          cursor
            ? { query, entries: [entry(), entry({ name: 'io.example/two' })], nextCursor: null }
            : { query },
        ),
      ),
    ),
    plan: vi.fn<McpPort['plan']>(async () => ok(plan(over.plan))),
    add: vi.fn<McpPort['add']>(async () => ok(outcome(over.outcome))),
    removePlan: vi.fn<McpPort['removePlan']>(async () =>
      ok(plan({ runs: null, stdin: null, fields: [], notes: [], ...over.plan })),
    ),
    remove: vi.fn<McpPort['remove']>(async (_p, _project, r) =>
      ok(outcome({ state: 'removed', signedOut: r.signOut ? true : null, ...over.outcome })),
    ),
    reconnect: vi.fn<McpPort['reconnect']>(async () => ok({ reconnected: 1, nextStart: 0, failed: 0 })),
    signIn: vi.fn<McpPort['signIn']>(async (_p, _t, _own, handler) => {
      onEvent = handler;
      return ok({ cancel });
    }),
    signInConsole: vi.fn<McpPort['signInConsole']>(async () => refuse('mcpSignInRunning')),
  };
  return { ...port, cancel, emit: (e: McpLoginEvent) => onEvent?.(e) };
}
type Fake = ReturnType<typeof fakePort>;

/** A clock on which every look is a second later: each button was there to be read. */
function slow(): () => number {
  let t = 0;
  return () => (t += 1_000);
}

function store(port: Fake, at: { project?: string | null; own?: boolean } = {}, now = slow()) {
  return new McpLibrary({
    port: () => port,
    at: () => ({ profileId: 'work', projectId: at.project ?? null, ownSetup: at.own ?? false }),
    now,
  });
}
/** Every call that runs the CLI. */
const cliCalls = (p: Fake) =>
  [p.add, p.remove, p.reconnect, p.signIn, p.signInConsole].reduce((n, f) => n + f.mock.calls.length, 0);

async function reviewed(
  port: Fake,
  at: { project?: string | null; own?: boolean } = {},
  now: () => number = slow(),
) {
  const s = store(port, at, now);
  s.startAdd();
  const flow = present(s.add);
  flow.name = 'weather';
  flow.form = { ...flow.form, command: 'npx', args: '-y\n@example/weather-mcp@1.4.2' };
  flow.addRow('env');
  flow.setRow('env', 1, { name: 'API_KEY', value: SECRET });
  await s.reviewAdd(user);
  return { s, flow };
}

afterEach(() => {
  library.close();
  useLibraryPort(ipcLibraryPort);
  useMcpPort(ipcMcpPort);
});

describe('registries are asked only after opt-in and a click (D5, C12)', () => {
  it('opening, typing and turning one on ask nothing; Search asks once', async () => {
    const port = fakePort();
    const s = store(port);
    await s.browse();
    s.query = 'weather';
    expect(s.registries?.every((r) => !r.on)).toBe(true);
    // Off: even the user's click asks nothing.
    await s.search(user);
    expect(port.search).not.toHaveBeenCalled();
    await s.setRegistry('official', true, user);
    expect(s.registry?.id).toBe('official');
    s.query = 'weather forecast';
    expect(port.search).not.toHaveBeenCalled();
    // A script's click never does.
    await s.search(script);
    expect(port.search).not.toHaveBeenCalled();
    await s.search(user);
    expect(port.search).toHaveBeenCalledTimes(1);
    expect(port.search).toHaveBeenCalledWith('official', 'weather forecast', null, false);
    // More asks for the next page of the same search; a name is listed once.
    s.query = 'something else';
    await s.search(user, true);
    expect(port.search).toHaveBeenLastCalledWith('official', 'weather forecast', 'page-2', false);
    expect(s.entries.map((e) => e.name)).toEqual(['io.example/weather', 'io.example/two']);
    await s.search(user, true);
    expect(port.search).toHaveBeenCalledTimes(2);
    // Off again: what it answered is gone, and it is not asked.
    await s.setRegistry('official', false, user);
    expect(s.pages).toEqual([]);
    await s.search(user);
    expect(port.search).toHaveBeenCalledTimes(2);
    expect(cliCalls(port)).toBe(0);
  });

  it('switches and own registries change only on a click', async () => {
    const port = fakePort();
    const s = store(port);
    await s.browse();
    await s.setRegistry('official', true, script);
    expect(await s.addRegistry('x', 'https://x.invalid', script)).toBe(false);
    await s.forgetRegistry('custom-1', script);
    for (const f of [port.setRegistry, port.addRegistry, port.removeRegistry])
      expect(f).not.toHaveBeenCalled();
  });

  it('opening the servers tab and the registries view contacts nothing', async () => {
    const port = fakePort({ on: true });
    const lib: LibraryPort = {
      ...notConnectedLibrary,
      available: true,
      open: async () =>
        ok({
          files: { at: 1, files: [], hooks: [], switches: [], unreadable: [], truncated: false },
          ownSetup: false,
          officialOffer: false,
          listsOnOpen: false,
        }),
    };
    useLibraryPort(lib);
    useMcpPort(port);
    await library.show('work', null, 'servers');
    expect(html(ServersTab)).toContain('data-mcp-browse-open');
    expect(port.registries).not.toHaveBeenCalled();
    await library.mcp.browse();
    expect(html(RegistryBrowser, { locked: false })).toContain('data-mcp-search');
    expect(port.search).not.toHaveBeenCalled();
    expect(port.plan).not.toHaveBeenCalled();
    expect(cliCalls(port)).toBe(0);
  });

  it('only a click reaches a registry or the CLI from any of the components', () => {
    const calls =
      /\b(?:mcp)\.(search|setRegistry|addRegistry|forgetRegistry|reviewAdd|runAdd|runRemove|reconnect|runSignIn|signInConsole)\(/u;
    let seen = 0;
    for (const [file, source] of Object.entries(SOURCES)) {
      expect(source, file).not.toMatch(/\$effect|onMount|setInterval|setTimeout/u);
      expect(source, file).not.toMatch(/<img|src=\{/u);
      const lines = source.split('\n');
      lines.forEach((line, i) => {
        const call = calls.exec(line);
        if (!call) return;
        seen += 1;
        const where = `${file}:${i + 1}`;
        // The call takes the DOM event, in a handler of this line or in a named one that does.
        expect(line, where).toMatch(/\be\b/u);
        const above = lines.slice(Math.max(0, i - 4), i + 1).join('\n');
        expect(above, where).toMatch(/onclick=\{|onsubmit=\{|\(e: MouseEvent\)/u);
      });
    }
    expect(seen).toBeGreaterThanOrEqual(12);
    // Every button that runs something or asks once more waits until it was there to be read.
    const runs =
      /<Button(?:(?!<Button)[\s\S])*?onclick=\{\(e\) => void mcp\.(?:runAdd|runRemove|runSignIn)\(/gu;
    const buttons = Object.values(SOURCES).flatMap((s) => s.match(runs) ?? []);
    expect(buttons).toHaveLength(6);
    for (const b of buttons) expect(b).toContain('!flow.gate.armed');
  });
});

describe('adding a server', () => {
  it('runs exactly what was planned, once, and drops every typed value', async () => {
    const port = fakePort();
    const { s, flow } = await reviewed(port);
    expect(flow.phase).toBe('review');
    expect(cliCalls(port)).toBe(0);
    const request = present(port.plan.mock.calls[0])[2];
    expect(request).toEqual({
      kind: 'manual',
      name: 'weather',
      scope: 'user',
      server: {
        kind: 'local',
        command: 'npx',
        args: [
          { value: '-y', secret: false },
          { value: '@example/weather-mcp@1.4.2', secret: false },
        ],
        env: [{ name: 'API_KEY', value: SECRET, secret: true }],
      },
    });
    await s.runAdd(script);
    expect(cliCalls(port)).toBe(0);
    await s.runAdd(user);
    expect(port.add).toHaveBeenCalledWith('work', null, request, false, false);
    expect(flow.phase).toBe('done');
    expect(JSON.stringify([flow.form, flow.typed, flow.request])).not.toContain(SECRET);
    await s.runAdd(user);
    expect(port.add).toHaveBeenCalledTimes(1);
    // Remembered by name, so it can be signed in to or removed right away.
    expect(s.added.get('work')).toEqual([{ name: 'weather', scope: 'user', projectId: null, remote: false }]);
    await s.reconnect(user);
    expect(port.reconnect).toHaveBeenCalledWith('work', 'weather');
  });

  it('drops the values after a failure, too, and on every way out', async () => {
    const failing = fakePort({ outcome: { ok: false, state: 'exists', message: 'already exists' } });
    const a = await reviewed(failing);
    await a.s.runAdd(user);
    expect(a.flow.phase).toBe('failed');
    expect(JSON.stringify([a.flow.form, a.flow.request])).not.toContain(SECRET);
    expect(a.s.added.get('work') ?? []).toEqual([]);
    // Trying again keeps what is no secret.
    a.s.editAdd();
    expect(a.flow.phase).toBe('form');
    expect(a.flow.form.command).toBe('npx');
    expect(a.flow.form.env).toEqual([{ id: 1, name: 'API_KEY', value: '', secret: true }]);
    const refused = fakePort();
    refused.add.mockResolvedValue(refuse('policyLocked'));
    const b = await reviewed(refused);
    await b.s.runAdd(user);
    expect(b.flow.phase).toBe('failed');
    expect(JSON.stringify([b.flow.form, b.flow.request])).not.toContain(SECRET);
    for (const leave of [(s: McpLibrary) => s.closeAdd(), (s: McpLibrary) => s.reset()]) {
      const c = await reviewed(fakePort());
      leave(c.s);
      expect(c.s.add).toBeNull();
      expect(JSON.stringify([c.flow.form, c.flow.typed, c.flow.request])).not.toContain(SECRET);
    }
  });

  it('going back to the form means a new plan', async () => {
    const port = fakePort();
    const { s, flow } = await reviewed(port);
    s.editAdd();
    expect(flow.request).toBeNull();
    await s.runAdd(user);
    expect(port.add).not.toHaveBeenCalled();
    flow.name = 'other';
    await s.reviewAdd(user);
    await s.runAdd(user);
    expect(present(port.add.mock.calls[0])[2].name).toBe('other');
  });

  it('a project server is shared only explicitly, in its project', async () => {
    const port = fakePort();
    const { s, flow } = await reviewed(port, { project: 'p1' });
    expect(flow.scope).toBe('local');
    expect(port.plan).toHaveBeenLastCalledWith('work', 'p1', expect.objectContaining({ scope: 'local' }));
    s.editAdd();
    flow.scope = 'project';
    await s.reviewAdd(user);
    await s.runAdd(user);
    expect(port.add).not.toHaveBeenCalled();
    flow.share = true;
    await s.runAdd(user);
    expect(port.add).toHaveBeenCalledWith('work', 'p1', expect.anything(), true, false);
    // A refusal (a literal secret) keeps the form with its reason, and runs nothing.
    const literal = fakePort();
    literal.plan.mockResolvedValue(refuse('literalSecret'));
    const b = await reviewed(literal, { project: 'p1' });
    expect([b.flow.phase, b.flow.error?.code]).toEqual(['form', 'literalSecret']);
    await b.s.runAdd(user);
    expect(literal.add).not.toHaveBeenCalled();
  });

  it('asks once more on the default login, and never runs what a policy blocks', async () => {
    const own = fakePort({ plan: { ownSetup: true } });
    const a = await reviewed(own, { own: true });
    await a.s.runAdd(user);
    expect(a.flow.phase).toBe('ownSetup');
    expect(own.add).not.toHaveBeenCalled();
    await a.s.runAdd(script);
    expect(own.add).not.toHaveBeenCalled();
    await a.s.runAdd(user);
    expect(own.add).toHaveBeenCalledWith('work', null, expect.anything(), false, true);
    const blocked = fakePort({ plan: { blocked: { code: 'denied', organization: true } } });
    const b = await reviewed(blocked);
    await b.s.runAdd(user);
    expect(blocked.add).not.toHaveBeenCalled();
    const shown = html(PlanView, { plan: plan({ blocked: { code: 'denied', organization: true } }) });
    expect(shown).toContain('data-mcp-blocked="denied"');
    expect(shown).toContain(en['mcp.blocked.denied']);
  });

  it('a double-click on Review or Run does not run what nobody read', async () => {
    let now = 5_000;
    const port = fakePort({ plan: { ownSetup: true } });
    const { s, flow } = await reviewed(port, { own: true }, () => now);
    expect(flow.phase).toBe('review');
    now += READ_MS - 1;
    await s.runAdd(user);
    expect(flow.phase).toBe('review');
    now += 1;
    await s.runAdd(user);
    expect(flow.phase).toBe('ownSetup');
    // The second half of that double-click lands on "Change it", at once or a little later.
    await s.runAdd({ isTrusted: true, detail: 2 });
    now += 250;
    await s.runAdd(user);
    expect(port.add).not.toHaveBeenCalled();
    now += READ_MS;
    await s.runAdd({ isTrusted: true, detail: 2 });
    expect(port.add).not.toHaveBeenCalled();
    await s.runAdd({ isTrusted: true, detail: 1 });
    expect(port.add).toHaveBeenCalledTimes(1);
    await s.startRemove({ name: 'weather', scope: 'user', remote: false }, null);
    await s.runRemove(user);
    expect(present(s.remove).phase).toBe('review');
    s.startSignIn({ server: 'docs', scope: 'user', projectId: null });
    await s.runSignIn(user);
    expect(present(s.signIn).phase).toBe('confirm');
    expect(port.remove).not.toHaveBeenCalled();
    expect(port.signIn).not.toHaveBeenCalled();
  });

  it('a server with its own Authorization header has nothing to sign in to', async () => {
    for (const [name, remote] of [
      ['Authorization', false],
      ['X-Team', true],
    ] as const) {
      const port = fakePort({
        plan: {
          runs: { kind: 'url', words: [], url: 'https://x.invalid/mcp', downloads: null },
          fields: [{ place: 'header', name, secret: true, reference: false }],
        },
      });
      const { s } = await reviewed(port);
      await s.runAdd(user);
      expect(s.added.get('work')?.[0]?.remote).toBe(remote);
    }
  });

  it('adds an entry by naming it, with the values it asks for', async () => {
    const port = fakePort({ on: true });
    const s = store(port);
    await s.browse();
    await s.search(user);
    s.startAdd(present(s.entries[0]));
    const flow = present(s.add);
    expect([flow.name, flow.optionId]).toEqual(['weather', 'package:0']);
    // A secret has no starting value, whatever the entry says.
    expect(flow.typed).toEqual({ 'arg:0': 'metric' });
    expect(missingInputs(flow.option, flow.typed).map((i) => i.id)).toEqual(['env:API_KEY']);
    flow.typed = { ...flow.typed, 'env:API_KEY': SECRET, stray: 'x' };
    await s.reviewAdd(user);
    expect(present(port.plan.mock.calls[0])[2]).toEqual({
      kind: 'registry',
      name: 'weather',
      scope: 'user',
      registryId: 'official',
      entry: 'io.example/weather',
      version: '1.4.2',
      option: 'package:0',
      inputs: { 'env:API_KEY': SECRET, 'arg:0': 'metric' },
    });
    await s.runAdd(user);
    expect(JSON.stringify([flow.typed, flow.request])).not.toContain(SECRET);
  });
});

describe('removing a server', () => {
  it('shows both commands, runs them on a click and forgets the server', async () => {
    const port = fakePort();
    const { s } = await reviewed(port);
    await s.runAdd(user);
    await s.startRemove({ name: 'weather', scope: 'user', remote: true }, null);
    const flow = present(s.remove);
    expect(port.removePlan).toHaveBeenLastCalledWith('work', null, {
      name: 'weather',
      scope: 'user',
      signOut: true,
    });
    await s.runRemove(script);
    expect(port.remove).not.toHaveBeenCalled();
    await s.runRemove(user);
    expect(flow.phase).toBe('done');
    expect(s.added.get('work')).toEqual([]);
  });

  it('a failed sign-out removes nothing; without it is another plan and another click', async () => {
    const port = fakePort();
    port.remove.mockResolvedValueOnce(ok(outcome({ ok: false, state: 'signOutFailed', signedOut: false })));
    const s = store(port);
    await s.startRemove({ name: 'docs', scope: 'user', remote: true }, null);
    const flow = present(s.remove);
    await s.runRemove(user);
    expect([flow.phase, flow.outcome?.state]).toEqual(['failed', 'signOutFailed']);
    await s.replanRemove(false);
    expect(flow.phase).toBe('review');
    expect(port.remove).toHaveBeenCalledTimes(1);
    await s.runRemove(user);
    expect(port.remove).toHaveBeenLastCalledWith(
      'work',
      null,
      { name: 'docs', scope: 'user', signOut: false },
      false,
      false,
    );
    expect(flow.phase).toBe('done');
  });

  it('asks once more on the default login and for the share of a project server', async () => {
    const port = fakePort({ plan: { ownSetup: true } });
    const s = store(port, { own: true });
    await s.startRemove({ name: 'docs', scope: 'project', remote: false }, 'p1');
    const flow = present(s.remove);
    await s.runRemove(user);
    expect(flow.phase).toBe('review');
    flow.share = true;
    await s.runRemove(user);
    expect(flow.phase).toBe('ownSetup');
    expect(port.remove).not.toHaveBeenCalled();
    await s.runRemove(user);
    expect(port.remove).toHaveBeenCalledWith('work', 'p1', expect.anything(), true, true);
  });
});

describe('signing in', () => {
  const target = { server: 'docs', scope: 'user' as const, projectId: null };

  it('shows the command, starts on a click and reports the end', async () => {
    const port = fakePort();
    const s = store(port);
    s.startSignIn(target);
    const flow = present(s.signIn);
    expect(flow.phase).toBe('confirm');
    await s.runSignIn(script);
    expect(port.signIn).not.toHaveBeenCalled();
    await s.runSignIn(user);
    expect(flow.phase).toBe('browser');
    port.emit({ type: 'exited', exitCode: 0 });
    expect(flow.phase).toBe('ended');
    port.emit({ type: 'reconnected', reconnected: 2, failed: 0 });
    expect([flow.phase, flow.result?.reconnected]).toEqual(['done', 2]);
  });

  it('asks once more on the default login, and cancels with the dialog', async () => {
    const port = fakePort();
    const s = store(port, { own: true });
    s.startSignIn(target);
    await s.runSignIn(user);
    expect(port.signIn).not.toHaveBeenCalled();
    await s.runSignIn(user);
    expect(port.signIn).toHaveBeenCalledWith('work', target, true, expect.anything());
    s.closeSignIn();
    expect(port.cancel).toHaveBeenCalledTimes(1);
    expect(s.signIn).toBeNull();
  });

  it('the console replaces the browser sign-in, whose end is no failure', async () => {
    const port = fakePort();
    port.signInConsole.mockResolvedValue(ok({} as never));
    const s = store(port);
    s.startSignIn(target);
    await s.runSignIn(user);
    const flow = present(s.signIn);
    expect(await s.signInConsole(script, { cols: 80, rows: 24 })).toBeNull();
    expect(await s.signInConsole(user, { cols: 80, rows: 24 })).not.toBeNull();
    expect(port.cancel).toHaveBeenCalledTimes(1);
    expect([flow.phase, flow.console, flow.exitCode]).toEqual(['browser', true, null]);
    port.emit({ type: 'exited', exitCode: 1 });
    expect(flow.phase).toBe('browser');
  });
});

describe('what a row offers and what the codes mean', () => {
  const server = (over: Partial<McpServerView>): McpServerView => ({
    name: 'docs',
    status: 'connected',
    source: 'user',
    scope: 'user',
    transport: 'http',
    program: null,
    script: null,
    args: null,
    argCount: null,
    origin: null,
    envNames: [],
    headerNames: [],
    hasHeadersHelper: false,
    serverInfo: null,
    error: null,
    failure: null,
    connectedAt: null,
    startedInMs: null,
    tools: [],
    ...over,
  });

  it('offers changes only for the user’s and the project’s own servers', () => {
    expect(serverActions(server({ status: 'needs-auth' }))).toEqual({
      scope: 'user',
      signIn: true,
      remove: true,
    });
    expect(serverActions(server({ scope: 'local', source: 'local' })).scope).toBe('local');
    expect(serverActions(server({ status: 'needs-auth', transport: 'stdio' })).signIn).toBe(false);
    for (const s of [
      server({ source: 'managed', scope: 'user' }),
      server({ source: 'enterprise', scope: 'enterprise' }),
      server({ source: 'plugin', scope: 'user', name: 'plugin:issue-kit:tracker' }),
      server({ source: 'claudeai', scope: 'claudeai', transport: 'claudeai-proxy' }),
      server({ source: 'dynamic', scope: 'dynamic' }),
      server({ source: null, scope: null }),
    ])
      expect(serverActions(s), s.source ?? '').toEqual({ scope: null, signIn: false, remove: false });
    expect(ownScope(server({ source: 'project', scope: null }))).toBe('project');
  });

  it('names clashes across scopes and leaves the same one to the CLI', () => {
    const known: KnownServer[] = [
      { name: 'docs', scope: 'user', projectId: null },
      { name: 'docs', scope: 'local', projectId: 'p2' },
      { name: 'other', scope: 'user', projectId: null },
    ];
    expect(clashes('docs', 'local', 'p1', known, null)).toEqual(['user']);
    expect(clashes('docs', 'user', null, known, null)).toEqual(['user', 'local']);
    expect(clashes('docs', 'local', 'p2', known, { clashes: ['project'] })).toEqual([
      'user',
      'local',
      'project',
    ]);
    expect(clashes('other', 'user', null, known, null)).toEqual(['user']);
    expect(clashes('new', 'user', null, known, { clashes: [] })).toEqual([]);
  });

  it('builds servers from forms and never prefills a secret', () => {
    const form = { ...emptyForm(), kind: 'remote' as const, url: ' https://x.invalid/mcp ' };
    expect(manualServer(form)).toEqual({
      kind: 'remote',
      transport: 'http',
      url: 'https://x.invalid/mcp',
      headers: [],
      oauth: null,
    });
    const server = manualServer({ ...form, clientId: 'c', callbackPort: '99999', clientSecret: SECRET });
    expect(server.kind === 'remote' && server.oauth).toEqual({
      clientId: 'c',
      callbackPort: null,
      clientSecret: SECRET,
    });
    expect(JSON.stringify(wiped({ ...form, clientSecret: SECRET }))).not.toContain(SECRET);
    expect(startingInputs(option())).toEqual({ 'arg:0': 'metric' });
    expect(inputsFor(option(), { 'arg:0': 'x', other: 'y' })).toEqual({ 'arg:0': 'x' });
    expect(firstOption(entry({ options: [option({ installable: false }), option({ id: 'b' })] }))?.id).toBe(
      'b',
    );
  });

  it('has words for every code the runtime sends', () => {
    const REASONS =
      'kind unpinned badPackage badUrl badEntry otherRegistry runtime runtimeOptions localHttp secretInUrl tooMany deleted';
    for (const r of REASONS.split(' ')) expect(en[reasonKey(r)], r).toBeTruthy();
    const NOTES = 'downloads unpinned secretInArgs mounts plainHttp sse oauthClient trustAgain managedName';
    for (const n of NOTES.split(' ')) expect(noteKey(n), n).not.toBeNull();
    for (const s of 'notSaved unconfirmed exists blocked reserved signOutFailed notFound'.split(' '))
      expect(stateKey(s), s).not.toBeNull();
    expect([stateKey('failed'), errorKey('odd'), kindKey('mcpb')]).toEqual([null, null, null]);
    expect(blockKey({ code: 'denied', organization: false })).toBe('mcp.blocked.deniedOwn');
  });

  it('shows the plan as the runtime masked it', () => {
    const body = html(PlanView, {
      plan: plan({ childEnv: ['MCP_CLIENT_SECRET'], folderPath: 'C:\\src\\app' }),
      warnings: ['Careful.'],
    });
    expect(body).toContain('data-mcp-stdin');
    expect(body).toContain('•••');
    expect(body).toContain('MCP_CLIENT_SECRET');
    expect(body).toContain('This downloads and runs code from npm on every start.');
    expect(body).toContain('Careful.');
    expect(body.replace(/<[^>]+>/gu, '')).toContain('claude mcp add-json weather - --scope user');
  });
});
