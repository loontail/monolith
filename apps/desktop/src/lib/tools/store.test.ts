// Settings, Tools as state: a switch on the
// click alone, put back with "Try again" when it failed; the user's own setup asked once per run; the
// trust dialog and the change after it; Remove; a plugin's declared command asked twice; Add's kinds.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnSetupStore } from '$lib/stores/ownSetup.svelte';
import type { CommandError, Result } from '$lib/runtime/types';
import { notConnectedTools, type LibraryOutcome, type ToolRow, type ToolsPort, type ToolsView } from './port';
import { ToolsStore } from './store.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const refused = (code: string, message = code): Result<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message },
});
const CLICK = { isTrusted: true, detail: 1 };
const SCRIPT = { isTrusted: false };

const row = (over: Partial<ToolRow>): ToolRow => ({
  id: 'skill:user:pdf',
  group: 'skill',
  name: 'pdf',
  scope: { kind: 'user', projectId: null, label: '' },
  on: true,
  switchable: true,
  locked: null,
  menu: ['edit', 'remove'],
  needsSignIn: false,
  server: null,
  pluginId: null,
  hook: null,
  parked: false,
  place: null,
  etag: 'e1',
  ...over,
});
const view = (rows: ToolRow[]): ToolsView => ({ rows, problems: [], serversCheckedAt: 1, truncated: false });
const PDF = row({});
const KIT = row({
  id: 'plugin:project:issue-kit@acme',
  group: 'plugin',
  name: 'issue-kit',
  pluginId: 'issue-kit@acme',
  scope: { kind: 'project', projectId: 'atlas', label: 'atlas' },
  menu: ['options', 'update', 'remove'],
});
const outcome = (over: Partial<LibraryOutcome> = {}): LibraryOutcome => ({
  ok: true,
  action: 'install',
  outcome: 'ok',
  message: '',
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
  at: 0,
  ...over,
});
const PREVIEW = {
  program: 'claude',
  args: ['plugin', 'install'],
  folder: 'account',
  folderPath: null,
  writes: [],
  ownSetup: false,
  policyLocked: false,
  network: true,
};

let clock = 0;
let port: {
  [K in keyof ToolsPort]: ToolsPort[K] extends (...a: infer A) => infer R
    ? ReturnType<typeof vi.fn<(...a: A) => R>>
    : ToolsPort[K];
};
let own: OwnSetupStore;
let trust: ReturnType<typeof vi.fn<(projectId: string, resume: () => Promise<unknown>) => void>>;
let opened: ReturnType<typeof vi.fn<(file: unknown, projectId: string | null) => void>>;
let store: ToolsStore;

beforeEach(() => {
  clock = 0;
  const fns = Object.fromEntries(
    Object.entries(notConnectedTools).map(([k, v]) => [k, typeof v === 'function' ? vi.fn(v) : v]),
  );
  port = fns as typeof port;
  port.open.mockResolvedValue(ok(view([PDF, KIT])));
  port.onChanged.mockReturnValue(() => {});
  own = new OwnSetupStore((id) => id === 'default');
  trust = vi.fn();
  opened = vi.fn();
  store = new ToolsStore({
    port: () => ({ ...(port as unknown as ToolsPort), available: true }),
    ownSetup: own,
    openFile: opened,
    openLink: vi.fn(),
    askTrust: trust,
    now: () => clock,
  });
});

describe('the page', () => {
  it('shows at once the rows of the account it showed last, and reads them again', async () => {
    await store.open('p1');
    store.close();
    expect(store.view).toBeNull();
    let answer: (v: Result<ToolsView>) => void = () => {};
    port.open.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const opening = store.open('p1');
    expect(store.view?.rows.map((r) => r.name)).toEqual(['pdf', 'issue-kit']);
    answer(ok(view([PDF])));
    await opening;
    expect(store.view?.rows.map((r) => r.name)).toEqual(['pdf']);
    // Another account waits for its own.
    store.close();
    const other = store.open('p2');
    expect(store.view).toBeNull();
    await other;
    expect(port.open.mock.calls.map(([id]) => id)).toEqual(['p1', 'p1', 'p2']);
  });

  it('keeps the rows of the account that shows while another is read, then shows the other whole', async () => {
    await store.open('p1');
    let answer: (v: Result<ToolsView>) => void = () => {};
    port.open.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const other = store.open('p2');
    // The rows as they were, and what is done to them is done to their own account.
    expect([store.profileId, store.view?.rows.map((r) => r.name), store.reading]).toEqual([
      'p1',
      ['pdf', 'issue-kit'],
      true,
    ]);
    answer(ok(view([PDF])));
    await other;
    expect([store.profileId, store.view?.rows.map((r) => r.name)]).toEqual(['p2', ['pdf']]);
    // A failure of the other account says so in their place.
    port.open.mockResolvedValueOnce({ status: 'error', error: { kind: 'io', message: 'gone' } } as never);
    await store.open('p3');
    expect([store.profileId, store.view, store.error?.message]).toEqual(['p3', null, 'gone']);
  });
});

describe('a switch', () => {
  it('writes on the click alone, is busy while it runs, and shows the rows it answered with', async () => {
    await store.open('work');
    const off = view([{ ...PDF, on: false, etag: 'e2' }, KIT]);
    let answer!: (r: Result<ToolsView>) => void;
    port.set.mockReturnValue(new Promise((done) => (answer = done)));
    await store.set(PDF, false, SCRIPT);
    expect(port.set).not.toHaveBeenCalled();
    const running = store.set(PDF, false, CLICK);
    expect(store.busy.has(PDF.id)).toBe(true);
    // A second click while it runs sends nothing.
    await store.set(PDF, false, CLICK);
    answer(ok(off));
    await running;
    expect(port.set).toHaveBeenCalledExactlyOnceWith('work', PDF.id, false, 'e1', false);
    expect(store.busy.size).toBe(0);
    expect(store.view?.rows[0]?.on).toBe(false);
  });

  it('comes back when the change failed, says why, and "Try again" sends it once more', async () => {
    await store.open('work');
    port.set.mockResolvedValueOnce(refused('settingsReadOnly', 'the file is read-only'));
    await store.set(PDF, false, CLICK);
    expect(store.view?.rows[0]?.on).toBe(true);
    expect(store.failed.get(PDF.id)?.error.code).toBe('settingsReadOnly');
    port.set.mockResolvedValueOnce(ok(view([{ ...PDF, on: false }, KIT])));
    await store.retry(PDF, CLICK);
    expect(port.set).toHaveBeenLastCalledWith('work', PDF.id, false, 'e1', false);
    expect(store.failed.size).toBe(0);
  });

  it('reads the rows again when the file changed under it', async () => {
    await store.open('work');
    port.set.mockResolvedValueOnce(refused('settingsChanged'));
    await store.set(PDF, false, CLICK);
    expect(port.open).toHaveBeenCalledTimes(2);
    expect(store.failed.get(PDF.id)?.error.code).toBe('settingsChanged');
  });

  it("of the organization's row, or one without a switch, sends nothing", async () => {
    await store.open('work');
    await store.set(row({ locked: 'managed' }), false, CLICK);
    await store.set(row({ switchable: false }), false, CLICK);
    expect(port.set).not.toHaveBeenCalled();
  });

  it('of two rows of one file go one after the other, the second with the etag the first answered', async () => {
    const TRIAGE = row({ id: 'skill:user:triage', name: 'triage', place: 'settings.json' });
    const pdf = { ...PDF, place: 'settings.json' };
    port.open.mockResolvedValue(ok(view([pdf, TRIAGE])));
    await store.open('work');
    let first!: (r: Result<ToolsView>) => void;
    port.set.mockReturnValueOnce(new Promise((done) => (first = done))).mockResolvedValueOnce(
      ok(
        view([
          { ...pdf, on: false, etag: 'e3' },
          { ...TRIAGE, on: false, etag: 'e3' },
        ]),
      ),
    );
    const one = store.set(pdf, false, CLICK);
    const two = store.set(TRIAGE, false, CLICK);
    await Promise.resolve();
    expect(port.set).toHaveBeenCalledOnce();
    expect(store.busy.has(TRIAGE.id)).toBe(true);
    first(
      ok(
        view([
          { ...pdf, on: false, etag: 'e2' },
          { ...TRIAGE, etag: 'e2' },
        ]),
      ),
    );
    await Promise.all([one, two]);
    expect(port.set.mock.calls.map((c) => [c[1], c[3]])).toEqual([
      [pdf.id, 'e1'],
      [TRIAGE.id, 'e2'],
    ]);
    expect(store.failed.size).toBe(0);
    expect(store.view?.rows.every((r) => !r.on)).toBe(true);
  });

  it('opens the trust dialog when the project asks, and goes on after it', async () => {
    await store.open('work');
    port.set.mockResolvedValueOnce(refused('trustRequired')).mockResolvedValueOnce(ok(view([PDF])));
    await store.set(KIT, false, CLICK);
    expect(trust).toHaveBeenCalledOnce();
    expect(trust.mock.calls[0]?.[0]).toBe('atlas');
    expect(store.failed.size).toBe(0);
    await trust.mock.calls[0]?.[1]();
    expect(port.set).toHaveBeenCalledTimes(2);
    expect(store.view?.rows).toHaveLength(1);
  });
});

describe("the user's own setup", () => {
  it('is asked once per run, before the first change; no is no change', async () => {
    await store.open('default');
    port.set.mockResolvedValue(ok(view([PDF, KIT])));
    const first = store.set(PDF, false, CLICK);
    await Promise.resolve();
    expect(own.asking).toBe('default');
    expect(port.set).not.toHaveBeenCalled();
    own.answer(false);
    await first;
    expect(port.set).not.toHaveBeenCalled();
    const second = store.set(PDF, false, CLICK);
    await Promise.resolve();
    own.answer(true);
    await second;
    expect(port.set).toHaveBeenLastCalledWith('default', PDF.id, false, 'e1', true);
    await store.set(PDF, true, CLICK);
    expect(own.asking).toBeNull();
    expect(port.set).toHaveBeenCalledTimes(2);
  });

  it('is asked when the core says so of another account, and the change runs once more', async () => {
    await store.open('work');
    port.set.mockResolvedValueOnce(refused('ownSetup')).mockResolvedValueOnce(ok(view([PDF])));
    const change = store.set(PDF, false, CLICK);
    await vi.waitFor(() => expect(own.asking).toBe('work'));
    own.answer(true);
    await change;
    expect(port.set.mock.calls.map((c) => c[4])).toEqual([false, true]);
  });
});

describe('Remove', () => {
  it("of a skill is the core's, after the question's click", async () => {
    await store.open('work');
    port.remove.mockResolvedValue(ok(view([KIT])));
    store.startRemove(PDF);
    await store.confirmRemove(SCRIPT);
    expect(port.remove).not.toHaveBeenCalled();
    await store.confirmRemove(CLICK);
    expect(port.remove).toHaveBeenCalledExactlyOnceWith('work', PDF.id, 'e1', false);
    expect(store.remove).toBeNull();
    expect(store.view?.rows).toEqual([KIT]);
  });

  it("of a plugin is the CLI's uninstall in its project, keeping its data when asked", async () => {
    await store.open('work');
    port.run.mockResolvedValue(ok(outcome({ action: 'uninstall' })));
    store.startRemove(KIT);
    if (store.remove) store.remove.keepData = true;
    await store.confirmRemove(CLICK);
    expect(port.run).toHaveBeenCalledExactlyOnceWith(
      'work',
      'atlas',
      { kind: 'uninstall', id: 'issue-kit@acme', scope: 'project', keepData: true },
      false,
      false,
    );
  });

  it("of a project's server opens the trust dialog, and removes it after it", async () => {
    const tracker = row({
      id: 'server:shared:local:atlas:issue-tracker',
      group: 'server',
      name: 'issue-tracker',
      server: 'shared',
      scope: { kind: 'project', projectId: 'atlas', label: 'atlas' },
    });
    port.open.mockResolvedValue(ok(view([tracker])));
    await store.open('work');
    port.removePlan.mockResolvedValueOnce(refused('trustRequired')).mockResolvedValueOnce(ok({} as never));
    port.removeServer.mockResolvedValue(
      ok({ ok: true, state: 'removed', message: '', signedOut: null, exitCode: 0, at: 0 } as never),
    );
    store.startRemove(tracker);
    await store.confirmRemove(CLICK);
    expect(store.remove?.error?.code).toBe('trustRequired');
    expect(trust.mock.calls[0]?.[0]).toBe('atlas');
    expect(port.removeServer).not.toHaveBeenCalled();
    await trust.mock.calls[0]?.[1]();
    expect(port.removeServer).toHaveBeenCalledOnce();
    expect(port.removeServer.mock.calls[0]?.[2]).toEqual({
      name: 'issue-tracker',
      scope: 'project',
      signOut: false,
    });
    expect(store.remove).toBeNull();
  });

  it("shows the CLI's refusal in the question", async () => {
    await store.open('work');
    port.run.mockResolvedValue(ok(outcome({ ok: false, failureCode: 'in_use', message: 'it is in use' })));
    store.startRemove(KIT);
    await store.confirmRemove(CLICK);
    expect(store.remove?.error?.message).toBe('it is in use');
  });
});

describe("a plugin's update", () => {
  it('shows what it runs, and a command its marketplace declares is asked once more', async () => {
    await store.open('work');
    port.preview.mockResolvedValue(ok(PREVIEW));
    const shown = {
      command: 'npx setup',
      sha256: 'a'.repeat(64),
      pluginId: KIT.pluginId,
      marketplace: 'acme',
      kind: 'command',
      matched: null,
      hiddenCharacters: false,
      truncated: false,
    };
    port.run
      .mockResolvedValueOnce(
        ok(outcome({ ok: false, failureCode: 'command_not_accepted', shownCommand: shown })),
      )
      .mockResolvedValueOnce(ok(outcome()));
    await store.startUpdate(KIT);
    expect(store.update?.phase).toBe('review');
    // Before it was there to be read: nothing.
    await store.confirmUpdate(CLICK);
    expect(port.run).not.toHaveBeenCalled();
    clock = 800;
    await store.confirmUpdate(CLICK);
    expect(port.run.mock.calls[0]?.[2]).toMatchObject({ kind: 'update', acceptSha256: null });
    expect(store.update?.phase).toBe('shown');
    await store.confirmUpdate(CLICK);
    expect(port.run).toHaveBeenCalledOnce();
    clock = 1_600;
    await store.confirmUpdate({ isTrusted: true, detail: 2 });
    expect(port.run).toHaveBeenCalledOnce();
    await store.confirmUpdate(CLICK);
    expect(port.run.mock.calls[1]?.[2]).toMatchObject({ kind: 'update', acceptSha256: 'a'.repeat(64) });
    expect(store.update?.phase).toBe('done');
  });
});

describe("a plugin's options", () => {
  it('leaves "Options" out of the menu once the CLI said there are none', async () => {
    await store.open('work');
    port.options.mockResolvedValue(ok({ pluginId: KIT.pluginId ?? '', options: [] }));
    await store.openOptions(KIT, CLICK);
    expect(store.options?.phase).toBe('form');
    expect(store.noOptions.has('issue-kit@acme')).toBe(true);
  });
});

describe("a project's command whose folder is not trusted as it is", () => {
  it('opens the trust dialog, and the same step runs after it: options, update, sign-in', async () => {
    await store.open('work');
    port.options
      .mockResolvedValueOnce(refused('trustRequired'))
      .mockResolvedValueOnce(ok({ pluginId: KIT.pluginId ?? '', options: [] }));
    await store.openOptions(KIT, CLICK);
    expect([store.options?.phase, trust.mock.calls.at(-1)?.[0]]).toEqual(['failed', 'atlas']);
    await trust.mock.calls.at(-1)?.[1]();
    expect(store.options?.phase).toBe('form');

    port.preview.mockResolvedValueOnce(refused('trustRequired')).mockResolvedValueOnce(ok(PREVIEW));
    await store.startUpdate(KIT);
    expect(store.update?.phase).toBe('failed');
    await trust.mock.calls.at(-1)?.[1]();
    expect(store.update?.phase).toBe('review');
    clock = 800;
    port.run.mockResolvedValueOnce(refused('trustRequired')).mockResolvedValueOnce(ok(outcome()));
    await store.confirmUpdate(CLICK);
    expect(store.update?.phase).toBe('failed');
    await trust.mock.calls.at(-1)?.[1]();
    expect(port.run).toHaveBeenCalledTimes(2);
    expect(store.update?.phase).toBe('done');

    const local = row({
      id: 'server:local:atlas:scratch',
      group: 'server',
      name: 'scratch',
      server: 'local',
      scope: { kind: 'project', projectId: 'atlas', label: 'atlas' },
    });
    port.signIn
      .mockResolvedValueOnce(refused('trustRequired'))
      .mockResolvedValueOnce(ok({ cancel: () => {} } as never));
    await store.startSignIn(local, CLICK);
    expect(store.signIn?.phase).toBe('failed');
    await trust.mock.calls.at(-1)?.[1]();
    expect(port.signIn).toHaveBeenCalledTimes(2);
    expect(store.signIn?.phase).toBe('browser');
  });

  it('in Add: the plan of a server or a plugin for that project is made after it', async () => {
    await store.open('work');
    port.plan
      .mockResolvedValueOnce(refused('trustRequired'))
      .mockResolvedValueOnce(ok({ blocked: null } as never));
    store.startAdd();
    const flow = store.add;
    if (!flow) throw new Error('no Add');
    const s = flow.server;
    s.byHand();
    s.name = 'tracker';
    s.form = { ...s.form, command: 'npx' };
    s.place = { kind: 'project', projectId: 'atlas' };
    await s.review(CLICK);
    expect([s.phase, s.error?.code, trust.mock.calls.at(-1)?.[0]]).toEqual([
      'form',
      'trustRequired',
      'atlas',
    ]);
    await trust.mock.calls.at(-1)?.[1]();
    expect(s.phase).toBe('review');

    const entry = {
      pluginId: 'lint@acme',
      name: 'lint',
      marketplace: 'acme',
      description: null,
      version: null,
      installCount: null,
      sourceKind: 'path',
      deprecated: false,
    };
    port.preview.mockResolvedValueOnce(refused('trustRequired')).mockResolvedValueOnce(ok(PREVIEW));
    flow.plugin.place = { kind: 'shared', projectId: 'atlas' };
    await flow.plugin.plan({ kind: 'install', entry: entry as never });
    expect([flow.plugin.phase, flow.plugin.preview]).toEqual(['review', null]);
    await trust.mock.calls.at(-1)?.[1]();
    expect(flow.plugin.preview).toEqual(PREVIEW);
    expect(port.preview.mock.calls.at(-1)?.[1]).toBe('atlas');
  });
});

describe('the page', () => {
  it('reads the files only; a failed read says why and Try again reads again', async () => {
    port.open.mockResolvedValueOnce(refused('', 'the database is locked'));
    await store.open('work');
    expect(store.error?.message).toBe('the database is locked');
    await store.read();
    expect(store.view?.rows).toHaveLength(2);
    expect(port.set).not.toHaveBeenCalled();
    expect(port.probe).not.toHaveBeenCalled();
    expect(port.lists).not.toHaveBeenCalled();
  });

  it('"Check" starts Claude Code once, on a click, and its reason stays in the row', async () => {
    await store.open('work');
    await store.check(SCRIPT);
    expect(port.probe).not.toHaveBeenCalled();
    port.probe.mockResolvedValue(refused('signedOut', 'Sign in first.'));
    await store.check(CLICK);
    expect(port.probe).toHaveBeenCalledOnce();
    expect(store.checkError?.message).toBe('Sign in first.');
  });

  it('keeps nothing of another account, and late answers change nothing', async () => {
    let late!: (r: Result<ToolsView>) => void;
    port.open.mockReturnValueOnce(new Promise((done) => (late = done)));
    const first = store.open('work');
    await store.open('personal');
    late(ok(view([KIT])));
    await first;
    expect(store.profileId).toBe('personal');
    expect(store.view?.rows).toHaveLength(2);
  });

  it('opens the editor on Edit of a skill', async () => {
    await store.open('work');
    const file = { root: { id: 'r' }, path: 'SKILL.md' };
    port.openFile.mockResolvedValue(ok(file as never));
    await store.edit(PDF, CLICK);
    expect(port.openFile).toHaveBeenCalledExactlyOnceWith('work', PDF.id);
    expect(opened).toHaveBeenCalledExactlyOnceWith(file, null);
  });
});

describe('Add', () => {
  const error = (message: string): CommandError => ({ kind: 'refused', code: null, message });

  it('of a skill makes its SKILL.md and opens it', async () => {
    await store.open('work');
    const file = { root: { id: 'r' }, path: '.claude/skills/notes/SKILL.md' };
    port.skillCreate.mockResolvedValue(
      ok({ file: file as never, view: view([PDF, KIT, row({ id: 's2', name: 'notes' })]) }),
    );
    store.startAdd();
    const skill = store.add?.skill;
    if (!skill) throw new Error('no Add');
    skill.name = 'notes';
    skill.place = { kind: 'project', projectId: 'atlas' };
    expect(await skill.create(CLICK)).toBe(true);
    expect(port.skillCreate).toHaveBeenCalledExactlyOnceWith('work', 'atlas', 'notes', '', false);
    expect(opened).toHaveBeenCalledExactlyOnceWith(file, 'atlas');
    expect(store.view?.rows).toHaveLength(3);
  });

  it('of a server by paste: the form, its plan, a click once it was read, and nothing typed stays', async () => {
    await store.open('work');
    const plan = {
      commands: [{ program: 'claude', args: ['mcp', 'add-json', 'tracker', '-'] }],
      stdin: '{}',
      childEnv: [],
      folder: 'account',
      folderPath: null,
      writes: [],
      runs: { kind: 'program', words: ['npx'], url: null, downloads: null },
      fields: [],
      notes: [],
      blocked: null,
      policyUnknown: false,
      clashes: [],
      ownSetup: false,
    };
    port.plan.mockResolvedValue(ok(plan as never));
    port.add.mockResolvedValue(
      ok({ ok: true, state: 'added', message: '', signedOut: null, exitCode: 0, at: 0 } as never),
    );
    store.startAdd();
    const s = store.add?.server;
    if (!s) throw new Error('no Add');
    expect(s.paste('npx -y @example/tracker-mcp')).toBe(true);
    expect(s.phase).toBe('form');
    expect(s.name).toBe('tracker');
    s.addRow('env');
    const env = s.form.env[0];
    if (!env) throw new Error('no row');
    s.setRow('env', env.id, { name: 'TRACKER_TOKEN', value: 'not-a-real-value' });
    await s.review(CLICK);
    expect(s.phase).toBe('review');
    expect(port.plan.mock.calls[0]?.[2]).toMatchObject({
      kind: 'manual',
      name: 'tracker',
      scope: 'user',
      server: { command: 'npx', env: [{ name: 'TRACKER_TOKEN', value: 'not-a-real-value', secret: true }] },
    });
    await s.confirm(CLICK, () => {});
    expect(port.add).not.toHaveBeenCalled();
    clock = 800;
    await s.confirm(CLICK, () => {});
    expect(port.add).toHaveBeenCalledOnce();
    expect(s.phase).toBe('added');
    expect(s.request).toBeNull();
    expect(JSON.stringify(s.form)).not.toContain('not-a-real-value');
  });

  it('of a server: typing is search words key by key; only a paste, Enter or Search reads it', async () => {
    await store.open('work');
    const registry = {
      id: 'official',
      name: 'MCP Registry',
      url: 'https://r.example.invalid',
      on: true,
      custom: false,
    };
    port.registries.mockResolvedValue(ok([registry]));
    const page = {
      registryId: 'official',
      entries: [],
      nextCursor: null,
      asOf: 0,
      cached: false,
      skipped: 0,
    };
    port.search.mockImplementation((_, query) => Promise.resolve(ok({ ...page, query })));
    store.startAdd();
    const s = store.add?.server;
    if (!s) throw new Error('no Add');
    for (const typed of ['python', 'https://mcp.linear.app/sse', 'docker run -i mcp/fetch', 'github/mcp']) {
      s.type('');
      for (let i = 1; i <= typed.length; i += 1) {
        s.type(typed.slice(0, i));
        expect(s.phase, typed.slice(0, i)).toBe('find');
      }
    }
    // Search words are searched, by Enter or the primary alike.
    s.type('python');
    await s.search(CLICK);
    expect(port.search).toHaveBeenLastCalledWith('official', 'python', null, false);
    s.type('github/mcp');
    await s.search(CLICK);
    expect(port.search).toHaveBeenLastCalledWith('official', 'github/mcp', null, false);
    // A command or an address typed whole fills the form on Enter.
    s.type('https://mcp.linear.app/sse');
    await s.search(CLICK);
    expect([s.phase, s.form.url]).toEqual(['form', 'https://mcp.linear.app/sse']);
  });

  it('of a server never sends a command line or a key to a registry', async () => {
    await store.open('work');
    port.registries.mockResolvedValue(
      ok([
        { id: 'official', name: 'MCP Registry', url: 'https://r.example.invalid', on: true, custom: false },
      ]),
    );
    store.startAdd();
    const s = store.add?.server;
    if (!s) throw new Error('no Add');
    const key = ['sk', 'ant', 'A'.repeat(30)].join('-');
    for (const typed of [key, 'tracker --token abc', 'https:/']) {
      s.type(typed);
      await s.search(CLICK);
      expect(s.notWords, typed).toBe(true);
      expect(s.phase).toBe('find');
    }
    expect(port.search).not.toHaveBeenCalled();
    // A paste with a variable before the command fills the form, its value masked there.
    expect(s.paste(`TRACKER_TOKEN=${key} npx -y @example/tracker-mcp`)).toBe(true);
    expect(s.form.env.map((r) => [r.name, r.masked])).toEqual([['TRACKER_TOKEN', true]]);
    expect(s.notWords).toBe(false);
    expect(port.search).not.toHaveBeenCalled();
  });

  it('of a server lists the first registry that is on as it opens, without a click', async () => {
    await store.open('work');
    const official = {
      id: 'official',
      name: 'MCP Registry',
      url: 'https://registry.example.invalid',
      on: true,
      custom: false,
    };
    port.registries.mockResolvedValue(ok([official]));
    port.search.mockImplementation((registryId, query) =>
      Promise.resolve(
        ok({ registryId, query, entries: [], nextCursor: null, asOf: 0, cached: false, skipped: 0 }),
      ),
    );
    store.startAdd();
    const s = store.add?.server;
    if (!s) throw new Error('no Add');
    await s.browse();
    expect(port.search).toHaveBeenCalledExactlyOnceWith('official', '', null, false);
    expect([s.page?.query, s.registryId, s.allOff]).toEqual(['', 'official', false]);
    // Listed once: opening it again asks nothing more.
    await s.browse();
    expect(port.search).toHaveBeenCalledOnce();
  });

  it('of a server says when every registry is off, and asks none of them until one is on', async () => {
    await store.open('work');
    const official = {
      id: 'official',
      name: 'MCP Registry',
      url: 'https://registry.example.invalid',
      on: false,
      custom: false,
    };
    port.registries.mockResolvedValue(ok([official]));
    port.setRegistry.mockResolvedValue(ok([{ ...official, on: true }]));
    port.search.mockImplementation((registryId, query) =>
      Promise.resolve(
        ok({ registryId, query, entries: [], nextCursor: null, asOf: 0, cached: false, skipped: 0 }),
      ),
    );
    store.startAdd();
    const s = store.add?.server;
    if (!s) throw new Error('no Add');
    await s.browse();
    expect(s.allOff).toBe(true);
    s.type('weather');
    await s.search(CLICK);
    expect(s.allOff).toBe(true);
    expect(port.search).not.toHaveBeenCalled();
    // Not the user's own click: nothing is turned on.
    await s.turnOn({ isTrusted: false, detail: 1 });
    expect(port.setRegistry).not.toHaveBeenCalled();
    await s.turnOn(CLICK);
    expect(port.setRegistry).toHaveBeenCalledExactlyOnceWith('official', true);
    expect(port.search).toHaveBeenCalledExactlyOnceWith('official', 'weather', null, false);
    expect(s.allOff).toBe(false);
  });

  it('of a server by hand: an empty form, an address typed into it, and its plan on a click', async () => {
    await store.open('work');
    port.plan.mockResolvedValue(ok({ blocked: null } as never));
    store.startAdd();
    const s = store.add?.server;
    if (!s) throw new Error('no Add');
    s.byHand();
    expect([s.phase, s.name, s.form.command, s.form.url]).toEqual(['form', '', '', '']);
    s.name = 'tracker';
    s.form = { ...s.form, runs: 'address', url: 'https://mcp.tracker.example.invalid/mcp' };
    s.addRow('headers');
    const header = s.form.headers[0];
    if (!header) throw new Error('no row');
    s.setRow('headers', header.id, { name: 'Authorization', value: 'not-a-real-value' });
    // Not the user's own click: nothing is planned.
    await s.review({ isTrusted: false, detail: 1 });
    expect(port.plan).not.toHaveBeenCalled();
    await s.review(CLICK);
    expect(s.phase).toBe('review');
    expect(port.plan.mock.calls[0]?.[2]).toEqual({
      kind: 'manual',
      name: 'tracker',
      scope: 'user',
      server: {
        kind: 'remote',
        transport: 'http',
        url: 'https://mcp.tracker.example.invalid/mcp',
        headers: [{ name: 'Authorization', value: 'not-a-real-value', secret: true }],
        oauth: null,
      },
    });
  });

  it('of a server from a registry: the picked entry, its option and its values', async () => {
    await store.open('work');
    const registry = {
      id: 'official',
      name: 'MCP Registry',
      url: 'https://registry.example.invalid',
      on: true,
      custom: false,
    };
    const entry = {
      name: 'io.example/weather',
      title: 'Weather',
      description: null,
      version: '1.2.0',
      status: 'active',
      publishedAt: null,
      repositoryUrl: null,
      websiteUrl: null,
      suggestedName: 'weather',
      options: [
        {
          id: 'package:0',
          kind: 'npm',
          target: '@example/weather-mcp',
          version: '1.2.0',
          installable: true,
          reason: null,
          inputs: [
            {
              id: 'env:WEATHER_KEY',
              label: 'WEATHER_KEY',
              place: 'env',
              description: null,
              required: true,
              secret: true,
              default: null,
              placeholder: null,
              choices: [],
              format: 'string',
              repeated: false,
            },
          ],
        },
      ],
    };
    port.registries.mockResolvedValue(ok([registry]));
    port.search.mockResolvedValue(
      ok({
        registryId: 'official',
        query: 'weather',
        entries: [entry],
        nextCursor: null,
        asOf: 0,
        cached: false,
        skipped: 0,
      }),
    );
    port.plan.mockResolvedValue(ok({ blocked: null } as never));
    store.startAdd();
    const s = store.add?.server;
    if (!s) throw new Error('no Add');
    s.type('weather');
    await s.search(CLICK);
    expect(port.search).toHaveBeenCalledOnce();
    const found = s.entries[0];
    if (!found) throw new Error('no entry');
    s.pick(found);
    expect([s.phase, s.name, s.option?.id]).toEqual(['form', 'weather', 'package:0']);
    s.inputs = { ...s.inputs, 'env:WEATHER_KEY': 'not-a-real-value' };
    await s.review(CLICK);
    expect(s.phase).toBe('review');
    expect(port.plan.mock.calls[0]?.[2]).toMatchObject({
      kind: 'registry',
      name: 'weather',
      scope: 'user',
      registryId: 'official',
      entry: 'io.example/weather',
      version: '1.2.0',
      option: 'package:0',
      inputs: { 'env:WEATHER_KEY': 'not-a-real-value' },
    });
  });

  it('of a plugin with a declared command: shown first, run only on the second click', async () => {
    await store.open('work');
    const entry = {
      pluginId: 'deploy@acme',
      name: 'deploy',
      marketplace: 'acme',
      description: null,
      version: null,
      installCount: null,
      sourceKind: 'command',
      deprecated: false,
    };
    port.lists.mockResolvedValue(
      ok({ asOf: 0, installed: [], available: [entry], marketplaces: [], problems: [] } as never),
    );
    port.preview.mockResolvedValue(ok(PREVIEW));
    const shown = {
      command: 'npx deploy-setup',
      sha256: 'b'.repeat(64),
      pluginId: 'deploy@acme',
      marketplace: 'acme',
      kind: 'command',
      matched: null,
      hiddenCharacters: false,
      truncated: false,
    };
    port.run
      .mockResolvedValueOnce(
        ok(outcome({ ok: false, failureCode: 'command_not_accepted', shownCommand: shown })),
      )
      .mockResolvedValueOnce(ok(outcome()));
    store.startAdd();
    const flow = store.add;
    if (!flow) throw new Error('no Add');
    flow.pick('plugin');
    await vi.waitFor(() => expect(flow.plugin.phase).toBe('list'));
    await flow.plugin.plan({ kind: 'install', entry: entry as never });
    clock = 800;
    await flow.plugin.confirm(CLICK, flow.setRunning);
    expect(flow.plugin.phase).toBe('shown');
    expect(port.run.mock.calls[0]?.[2]).toMatchObject({ kind: 'install', acceptSha256: null });
    await flow.plugin.confirm(CLICK, flow.setRunning);
    expect(port.run).toHaveBeenCalledOnce();
    clock = 1_600;
    await flow.plugin.confirm(CLICK, flow.setRunning);
    expect(port.run.mock.calls[1]?.[2]).toMatchObject({ kind: 'install', acceptSha256: 'b'.repeat(64) });
    expect(flow.plugin.phase).toBe('done');
  });

  it('of a hook saves its form, and says why it could not', async () => {
    await store.open('work');
    port.hookSave.mockResolvedValueOnce({ status: 'error', error: error('Pick an event.') });
    store.startAdd();
    const hook = store.add?.hook;
    if (!hook) throw new Error('no Add');
    hook.event = 'PostToolUse';
    hook.matcher = ' Write|Edit ';
    hook.command = 'pwsh -File format.ps1';
    expect(await hook.save(CLICK)).toBe(false);
    expect(hook.error?.message).toBe('Pick an event.');
    port.hookSave.mockResolvedValueOnce(ok(view([PDF])));
    expect(await hook.save(CLICK)).toBe(true);
    expect(port.hookSave).toHaveBeenLastCalledWith(
      'work',
      null,
      null,
      { event: 'PostToolUse', matcher: 'Write|Edit', command: 'pwsh -File format.ps1', projectId: null },
      false,
    );
  });

  it('Edit of a server keeps its name and marks what was never read', async () => {
    const server = row({ id: 'server:user:db', group: 'server', name: 'db', server: 'account' });
    port.open.mockResolvedValue(ok(view([server])));
    await store.open('work');
    port.serverRead.mockResolvedValue(
      ok({
        name: 'db',
        transport: 'stdio',
        program: 'npx',
        args: null,
        argCount: 2,
        origin: null,
        envNames: ['URL'],
        headerNames: [],
      }),
    );
    await store.edit(server, CLICK);
    const s = store.add?.server;
    expect(store.add?.editing?.id).toBe(server.id);
    expect(s?.name).toBe('db');
    expect(s?.form.again.args).toBe(true);
    expect(s?.form.env[0]?.again).toBe(true);
  });

  it('Edit of a server whose add failed after the removal reads the rows again', async () => {
    const server = row({ id: 'server:user:db', group: 'server', name: 'db', server: 'account' });
    port.open.mockResolvedValue(ok(view([server])));
    await store.open('work');
    port.serverRead.mockResolvedValue(
      ok({
        name: 'db',
        transport: 'stdio',
        program: 'npx',
        args: ['db-server'],
        argCount: 1,
        origin: null,
        envNames: [],
        headerNames: [],
      }),
    );
    port.plan.mockResolvedValue(ok({ blocked: null } as never));
    port.removePlan.mockResolvedValue(ok({} as never));
    port.removeServer.mockResolvedValue(
      ok({ ok: true, state: 'removed', message: '', signedOut: null, exitCode: 0, at: 0 } as never),
    );
    port.add.mockResolvedValue(refused('signInRunning', 'another sign-in runs'));
    await store.edit(server, CLICK);
    const s = store.add?.server;
    if (!s) throw new Error('no Edit');
    await s.review(CLICK);
    clock = 800;
    port.open.mockResolvedValue(ok(view([])));
    await s.confirm(CLICK, () => {});
    expect([s.phase, s.error?.code, s.removed]).toEqual(['failed', 'signInRunning', true]);
    expect(store.view?.rows).toEqual([]);
  });
});
