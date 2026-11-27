// @vitest-environment happy-dom
// When a language server starts (W4-10): only for a language that is on, only in a trusted
// folder, only after the user's Start (L16), and one per launch and folder; and when it ends: its
// language is switched off, its server is another one, its folder is no longer trusted. The host
// port is fake-lsp's when it is built; here it counts starts and never spawns.

import { EditorState } from '@codemirror/state';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RootInfo } from '$lib/ipc/bindings';
import type { Buffer } from '$lib/workspace/editor/buffer';
import type { LaunchPreview, LspHostPort } from './port';

const fakes = vi.hoisted(() => ({
  lspListeners: [] as (() => void)[],
  languageListeners: [] as ((languages: string[]) => void)[],
  notes: [] as string[],
  on: ['rust'] as string[],
}));

vi.mock('$lib/stores', () => ({
  app: { chat: () => null },
  layout: { key: 'p1', open: () => undefined },
  links: { request: () => true },
  lsp: { listen: (l: () => void) => fakes.lspListeners.push(l) },
  notices: { push: (_k: string, text: string) => fakes.notes.push(text) },
  settings: { get: () => false },
  worktrees: { ensure: async () => undefined, byId: new Map() },
}));
vi.mock('$lib/workspace', () => ({ parseOpenedText: () => null, workspace: {} }));
vi.mock('$lib/workspace/files', () => ({ files: { docs: new Map(), roots: async () => [] } }));
vi.mock('./settings.svelte', () => ({
  languageSettings: {
    load: async () => undefined,
    enabled: (l: string) => fakes.on.includes(l),
    listen: (l: (languages: string[]) => void) => void fakes.languageListeners.push(l),
  },
}));

const { folderOf, LspClients } = await import('./clients.svelte');
const stores = await import('$lib/stores');
const { useHostPort } = await import('./port');

type World = {
  port: LspHostPort & { starts: number; stops: string[]; previews: number; confirms: string[] };
  trusted: boolean;
  confirmed: boolean;
  errorCode: string | null;
};

function makePort(w: { trusted: boolean; confirmed: boolean; errorCode: string | null }) {
  const preview = (): LaunchPreview => ({
    launch: {
      server: 'rust-analyzer',
      name: 'rust-analyzer',
      program: 'C:\\lsp\\ra.exe',
      args: [],
      envAdditions: [],
      version: '1',
      source: 'managed',
    },
    fingerprint: 'fp',
    folder: 'C:\\proj',
    trusted: w.trusted,
    confirmed: w.confirmed,
    projectLocal: false,
  });
  return {
    starts: 0,
    stops: [] as string[],
    previews: 0,
    confirms: [] as string[],
    async preview() {
      this.previews++;
      if (w.errorCode)
        return {
          status: 'error' as const,
          error: { kind: 'refused' as const, code: w.errorCode, message: 'not here' },
        };
      return { status: 'ok' as const, data: preview() };
    },
    async confirm(_l: string, _f: unknown, fingerprint: string) {
      this.confirms.push(fingerprint);
      w.confirmed = true;
      return { status: 'ok' as const, data: preview() };
    },
    async start() {
      this.starts++;
      // The host never answers `initialize` here: the state is what the tests look at.
      return {
        status: 'ok' as const,
        data: { hostId: `h${this.starts}`, launch: preview().launch, attached: false },
      };
    },
    async send() {
      return { status: 'ok' as const, data: null };
    },
    async stop(hostId: string) {
      this.stops.push(hostId);
      return { status: 'ok' as const, data: null };
    },
    async output() {
      return { status: 'ok' as const, data: '' };
    },
  };
}

function buffer(
  name: string,
  root: { kind: string; path: string } = { kind: 'project', path: 'C:\\proj' },
): Buffer {
  const state = EditorState.create({ doc: 'fn main() {}' });
  return {
    doc: {
      key: `file:${name}`,
      name,
      path: `${root.path}\\${name}`,
      root,
      target: { scope: { kind: 'project', id: 'p1' }, base: root.path, path: name },
      writable: true,
    },
    band: 'full',
    state,
    view: null,
    apply: () => undefined,
  } as unknown as Buffer;
}

let world: World;

function setup(over: Partial<{ trusted: boolean; confirmed: boolean; errorCode: string | null }> = {}) {
  const w = { trusted: true, confirmed: false, errorCode: null, ...over };
  const port = makePort(w);
  useHostPort(port as unknown as LspHostPort);
  world = { ...w, port } as unknown as World;
  Object.defineProperties(world, {
    trusted: { get: () => w.trusted, set: (v) => (w.trusted = v) },
    confirmed: { get: () => w.confirmed, set: (v) => (w.confirmed = v) },
    errorCode: { get: () => w.errorCode, set: (v) => (w.errorCode = v) },
  });
  return new LspClients();
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/** The user switched a language, or it got another server. */
async function switched(...languages: string[]) {
  for (const l of fakes.languageListeners) l(languages);
  for (let i = 0; i < 5; i++) await tick();
}

beforeEach(() => {
  fakes.notes.length = 0;
  fakes.lspListeners.length = 0;
  fakes.languageListeners.length = 0;
  fakes.on = ['rust'];
});

describe('starting language servers', () => {
  it('starts nothing before the confirmation', async () => {
    const clients = setup();
    const b = buffer('main.rs');
    await clients.attach(b);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('confirm');
    expect(world.port.starts).toBe(0);
    const key = clients.entryKeyOf(b.doc.key) ?? '';
    // Not now: nothing starts, and the card can come back.
    clients.decline(key);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('declined');
    clients.ask(key);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('confirm');
    expect(world.port.starts).toBe(0);
    // A script cannot confirm: only the user's click.
    await clients.confirm(key, { isTrusted: false });
    expect(world.port.confirms).toEqual([]);
    expect(world.port.starts).toBe(0);
    // The click records exactly the fingerprint the card showed, then starts once.
    void clients.confirm(key, { isTrusted: true });
    await tick();
    await tick();
    expect(world.port.confirms).toEqual(['fp']);
    expect(world.port.starts).toBe(1);
  });

  it('starts at once for a confirmed launch, shared by files of one language', async () => {
    const clients = setup({ confirmed: true });
    const a = buffer('main.rs');
    const c = buffer('src/lib.rs');
    void clients.attach(a);
    await tick();
    await tick();
    void clients.attach(c);
    await tick();
    await tick();
    expect(world.port.starts).toBe(1);
    expect(clients.stateOf(c.doc.key)?.kind).toBe('server');
    expect(clients.entryKeyOf(a.doc.key)).toBe(clients.entryKeyOf(c.doc.key));
  });

  it('starts nothing in an untrusted folder, and looks again after a retry', async () => {
    const clients = setup({ trusted: false, confirmed: true });
    const b = buffer('main.rs');
    await clients.attach(b);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('untrusted');
    expect(world.port.starts).toBe(0);
    world.trusted = true;
    void clients.retry();
    await tick();
    await tick();
    expect(clients.stateOf(b.doc.key)?.kind).toBe('server');
    expect(world.port.starts).toBe(1);
  });

  it('waits while its server is not there, and starts when it is', async () => {
    const clients = setup({ confirmed: true, errorCode: 'notInstalled' });
    const b = buffer('main.rs');
    await clients.attach(b);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('notConfigured');
    expect(world.port.starts).toBe(0);
    world.errorCode = null;
    // The languages after an install.
    for (const l of fakes.lspListeners) l();
    await tick();
    await tick();
    expect(clients.stateOf(b.doc.key)?.kind).toBe('server');
  });

  it('does nothing for a language that is off, for files it does not know, or outside a project', async () => {
    const clients = setup({ confirmed: true });
    fakes.on = [];
    await clients.attach(buffer('main.rs'));
    await clients.attach(buffer('notes.txt'));
    fakes.on = ['rust'];
    await clients.attach(buffer('main.rs', { kind: 'attachments', path: 'C:\\att' }));
    await clients.attach(buffer('added.rs', { kind: 'addedDir', path: 'C:\\added' }));
    expect(world.port.previews).toBe(0);
    expect(world.port.starts).toBe(0);
  });

  it('asks again when the command line changed since the card showed it', async () => {
    const clients = setup();
    const b = buffer('main.rs');
    await clients.attach(b);
    const key = clients.entryKeyOf(b.doc.key) ?? '';
    const port = world.port as unknown as { confirm: LspHostPort['confirm'] };
    port.confirm = async () => ({
      status: 'error',
      error: { kind: 'refused', code: 'launchChanged', message: 'changed' },
    });
    await clients.confirm(key, { isTrusted: true });
    expect(clients.stateOf(b.doc.key)?.kind).toBe('confirm');
    expect(world.port.starts).toBe(0);
  });
});

describe('a language that is switched', () => {
  it('on: files that are open get its server; off: it ends, at once', async () => {
    const clients = setup({ confirmed: true });
    fakes.on = [];
    const b = buffer('main.rs');
    await clients.attach(b);
    expect([clients.stateOf(b.doc.key), world.port.previews]).toEqual([null, 0]);
    fakes.on = ['rust'];
    await switched('rust');
    expect(clients.stateOf(b.doc.key)?.kind).toBe('server');
    expect(world.port.starts).toBe(1);
    // Another language is none of its.
    await switched('python');
    expect([world.port.starts, world.port.stops]).toEqual([1, []]);

    fakes.on = [];
    await switched('rust');
    expect(clients.stateOf(b.doc.key)).toBeNull();
    expect(world.port.stops).toEqual(['h1']);
    fakes.on = ['rust'];
    await switched('rust');
    expect(clients.stateOf(b.doc.key)?.kind).toBe('server');
    expect(world.port.starts).toBe(2);
  });

  it('with another server: the running one ends, and the new one starts for the same files', async () => {
    const clients = setup({ confirmed: true });
    const b = buffer('main.rs');
    void clients.attach(b);
    for (let i = 0; i < 3; i++) await tick();
    expect(world.port.starts).toBe(1);
    await switched('rust');
    expect(world.port.stops).toEqual(['h1']);
    expect(world.port.starts).toBe(2);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('server');
  });

  describe('that shares its server with another language', () => {
    async function shared() {
      const clients = setup({ confirmed: true });
      fakes.on = ['typescript', 'javascript'];
      const ts = buffer('a.ts');
      const js = buffer('b.js');
      void clients.attach(ts);
      for (let i = 0; i < 3; i++) await tick();
      void clients.attach(js);
      for (let i = 0; i < 3; i++) await tick();
      const state = clients.stateOf(ts.doc.key);
      if (state?.kind !== 'server') throw new Error('no server');
      expect(clients.stateOf(js.doc.key)).toEqual(state);
      expect(world.port.starts).toBe(1);
      return { clients, ts, js, server: state.server };
    }

    it.each([
      ['javascript', 'typescript'],
      ['typescript', 'javascript'],
    ])('%s off and on again: the files of %s keep the server', async (switching, other) => {
      const { clients, ts, js, server } = await shared();
      const [mine, theirs] = switching === 'javascript' ? [js, ts] : [ts, js];
      fakes.on = [other];
      await switched(switching);
      expect(world.port.stops).toEqual([]);
      expect(clients.stateOf(mine.doc.key)).toBeNull();
      expect(clients.stateOf(theirs.doc.key)).toEqual({ kind: 'server', server });
      // A language that is off says nothing of the server it no longer uses.
      server.status = 'crashed';
      expect([clients.health(switching), clients.health(other)]).toEqual([
        null,
        { kind: 'crashed', crashes: 0 },
      ]);
      server.status = 'starting';

      fakes.on = ['typescript', 'javascript'];
      await switched(switching);
      expect([world.port.starts, world.port.stops]).toEqual([1, []]);
      expect(clients.stateOf(mine.doc.key)).toEqual({ kind: 'server', server });
      expect(clients.stateOf(theirs.doc.key)).toEqual({ kind: 'server', server });
    });

    it('with another server: it restarts once, for the files of both', async () => {
      const { clients, ts, js, server } = await shared();
      await switched('typescript', 'javascript');
      expect([world.port.starts, world.port.stops]).toEqual([2, ['h1']]);
      const now = clients.stateOf(ts.doc.key);
      if (now?.kind !== 'server') throw new Error('no server');
      expect(now.server).not.toBe(server);
      expect(clients.stateOf(js.doc.key)).toEqual(now);
    });

    it('when one of them gets another server, the other is looked at again too', async () => {
      const { clients, ts, js } = await shared();
      await switched('typescript');
      expect([world.port.starts, world.port.stops]).toEqual([2, ['h1']]);
      expect(clients.stateOf(js.doc.key)?.kind).toBe('server');
      expect(clients.stateOf(js.doc.key)).toEqual(clients.stateOf(ts.doc.key));
    });

    it('a trust taken back ends it once, for the files of both', async () => {
      const { clients, ts, js } = await shared();
      world.trusted = false;
      await clients.trustChanged('p1');
      expect(world.port.stops).toEqual(['h1']);
      expect([clients.stateOf(ts.doc.key)?.kind, clients.stateOf(js.doc.key)?.kind]).toEqual([
        'untrusted',
        'untrusted',
      ]);
    });
  });

  it('a file that is opened while the languages are read is attached once', async () => {
    const clients = setup({ confirmed: true });
    const b = buffer('main.rs');
    const first = clients.attach(b);
    await switched('rust');
    await first;
    await tick();
    expect(world.port.starts).toBe(1);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('server');
  });
});

describe('a project whose trust is taken back', () => {
  it('ends its servers, and they start when it is given again', async () => {
    const clients = setup({ confirmed: true });
    const b = buffer('main.rs');
    void clients.attach(b);
    for (let i = 0; i < 3; i++) await tick();
    world.trusted = false;
    await clients.trustChanged('another');
    expect(world.port.stops).toEqual([]);
    await clients.trustChanged('p1');
    expect(world.port.stops).toEqual(['h1']);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('untrusted');
    world.trusted = true;
    void clients.trustChanged('p1');
    for (let i = 0; i < 3; i++) await tick();
    expect(clients.stateOf(b.doc.key)?.kind).toBe('server');
    expect(world.port.starts).toBe(2);
  });
});

describe('what Settings says of a language', () => {
  async function running() {
    const clients = setup({ confirmed: true });
    const b = buffer('main.rs');
    void clients.attach(b);
    for (let i = 0; i < 3; i++) await tick();
    const state = clients.stateOf(b.doc.key);
    if (state?.kind !== 'server') throw new Error('no server');
    return { clients, server: state.server };
  }

  it('how often its server ended by itself, until the user tries again', async () => {
    const { clients, server } = await running();
    expect(clients.health('rust')).toBeNull();
    server.status = 'crashed';
    server.crashes = 2;
    expect(clients.health('rust')).toEqual({ kind: 'crashed', crashes: 2 });
    expect(clients.health('python')).toBeNull();
    server.status = 'failed';
    server.error = 'initialize: no answer';
    expect(clients.health('rust')).toEqual({ kind: 'failed', reason: 'initialize: no answer' });
    await clients.restartLanguage('rust', { isTrusted: false });
    expect(world.port.starts).toBe(1);
    void clients.restartLanguage('rust', { isTrusted: true });
    for (let i = 0; i < 3; i++) await tick();
    expect(world.port.starts).toBe(2);
    expect([server.crashes, clients.health('rust')]).toEqual([0, null]);
  });

  it('that its files are not as they were installed', async () => {
    const clients = setup({ errorCode: 'tampered' });
    await clients.attach(buffer('main.rs'));
    expect(clients.health('rust')).toEqual({ kind: 'tampered' });
  });
});

describe('the server folder of a file tab', () => {
  const root = (kind: string) => ({ kind, path: 'C:\\trees\\aspen' }) as RootInfo;

  it('is the worktree’s for the roots of a worktree, also before a chat runs in it', async () => {
    const byId = stores.worktrees.byId as Map<string, unknown>;
    byId.set('wt1', { id: 'wt1', projectId: 'p1', path: 'C:\\trees\\aspen' });
    const scope = { kind: 'worktree', id: 'wt1' } as const;
    expect(await folderOf(scope, root('worktree'))).toEqual({ projectId: 'p1', worktreeId: 'wt1' });
    expect(await folderOf(scope, root('chatCwd'))).toEqual({ projectId: 'p1', worktreeId: 'wt1' });
    expect(await folderOf(scope, root('addedDir'))).toBeNull();
    expect(await folderOf({ kind: 'worktree', id: 'gone' }, root('worktree'))).toBeNull();
    byId.clear();
  });
});
