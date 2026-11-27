// @vitest-environment happy-dom
// When a language server starts (files-editor.md 2.15, 6.3): only for a language that is on, only in
// a trusted folder, then at once (the switch is the consent), except a program inside the folder,
// which waits for the user's Review; one per launch and folder. When it ends: its language is
// switched off, its server is another one, its folder is no longer trusted. And what Shift+F12
// lists. The host port is fake-lsp's when it is built; here it counts starts and never spawns.

import { EditorState } from '@codemirror/state';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Buffer } from '$lib/workspace/editor/buffer';
import type { LaunchPreview, LspHostPort } from './port';

const fakes = vi.hoisted(() => ({
  lspListeners: [] as (() => void)[],
  languageListeners: [] as ((languages: string[]) => void)[],
  trustListeners: [] as ((projectId: string, trusted: boolean) => void)[],
  asked: [] as unknown[][],
  panels: [] as unknown[][],
  notes: [] as string[],
  on: ['rust'] as string[],
  /** The files the guard resolves, by path, and their text. */
  disk: new Map<string, string>(),
}));

vi.mock('$lib/stores', () => ({
  app: { chat: () => null },
  layout: {
    key: 'p1',
    open: () => undefined,
    openPanel: (...a: unknown[]) => void fakes.panels.push(a),
  },
  links: { request: () => true },
  lsp: { listen: (l: () => void) => fakes.lspListeners.push(l) },
  notices: { push: (_k: string, text: string) => fakes.notes.push(text) },
  sessions: {
    askTrust: (...a: unknown[]) => void fakes.asked.push(a),
    onTrust: (l: (projectId: string, trusted: boolean) => void) => void fakes.trustListeners.push(l),
  },
  settings: { get: () => false },
  worktrees: { ensure: async () => undefined, byId: new Map() },
}));
vi.mock('$lib/workspace', () => ({
  parseOpenedText: (text: string) => ({ text }),
  workspace: {
    fsResolve: async (_scope: unknown, paths: string[]) => ({
      status: 'ok',
      data: paths.map((p) =>
        fakes.disk.has(p.toLowerCase())
          ? { root: 'r1', path: p.slice('C:\\proj\\'.length).replaceAll('\\', '/'), isDir: false }
          : null,
      ),
    }),
    fsOpenText: async (_root: string, path: string) => ({
      status: 'ok',
      data: fakes.disk.get(`c:\\proj\\${path.replaceAll('/', '\\')}`.toLowerCase()) ?? '',
    }),
  },
}));
vi.mock('$lib/workspace/files', () => ({
  files: {
    docs: new Map(),
    roots: async () => [{ id: 'r1', kind: 'project', path: 'C:\\proj', readOnly: false, isFile: false }],
  },
}));
vi.mock('./settings.svelte', () => ({
  languageSettings: {
    load: async () => undefined,
    enabled: (l: string) => fakes.on.includes(l),
    listen: (l: (languages: string[]) => void) => void fakes.languageListeners.push(l),
  },
}));

const { LspClients } = await import('./clients.svelte');
const { useHostPort } = await import('./port');
const { references } = await import('./references.svelte');

type Knobs = {
  trusted: boolean;
  /** The server's program lies in the folder. */
  local: boolean;
  confirmed: boolean;
  errorCode: string | null;
};

type World = Knobs & {
  port: LspHostPort & { starts: number; stops: string[]; previews: number; confirms: string[] };
};

function makePort(w: Knobs) {
  const preview = (): LaunchPreview => ({
    launch: {
      server: 'rust-analyzer',
      name: 'rust-analyzer',
      program: w.local ? 'C:\\proj\\tools\\ra.exe' : 'C:\\lsp\\ra.exe',
      args: [],
      envAdditions: [],
      version: '1',
      source: 'managed',
    },
    fingerprint: 'fp',
    folder: 'C:\\proj',
    trusted: w.trusted,
    confirmed: w.local && w.confirmed,
    projectLocal: w.local,
    needsConfirm: w.local && !w.confirmed,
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
      if (!w.local)
        return {
          status: 'error' as const,
          error: { kind: 'refused' as const, code: 'notNeeded', message: 'not needed' },
        };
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

function setup(over: Partial<Knobs> = {}) {
  const w: Knobs = { trusted: true, local: false, confirmed: false, errorCode: null, ...over };
  const port = makePort(w);
  useHostPort(port as unknown as LspHostPort);
  world = { ...w, port } as unknown as World;
  Object.defineProperties(world, {
    trusted: { get: () => w.trusted, set: (v) => (w.trusted = v) },
    local: { get: () => w.local, set: (v) => (w.local = v) },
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

/** The user trusted a folder of a project (anywhere), or took the project's trust back. */
async function trusts(projectId: string, trusted: boolean) {
  for (const l of fakes.trustListeners) l(projectId, trusted);
  for (let i = 0; i < 5; i++) await tick();
}

beforeEach(() => {
  fakes.notes.length = 0;
  fakes.lspListeners.length = 0;
  fakes.languageListeners.length = 0;
  fakes.trustListeners.length = 0;
  fakes.asked.length = 0;
  fakes.panels.length = 0;
  fakes.disk.clear();
  fakes.on = ['rust'];
  references.clear();
});

describe('starting language servers', () => {
  it('starts at once in a trusted folder, one server shared by files of one language', async () => {
    const clients = setup();
    const a = buffer('main.rs');
    const c = buffer('src/lib.rs');
    void clients.attach(a);
    await tick();
    await tick();
    void clients.attach(c);
    await tick();
    await tick();
    expect(world.port.starts).toBe(1);
    expect(world.port.confirms).toEqual([]);
    expect(clients.stateOf(c.doc.key)?.kind).toBe('server');
    expect(clients.entryKeyOf(a.doc.key)).toBe(clients.entryKeyOf(c.doc.key));
    // No card, no notice: nothing was said that the user did not ask for.
    expect(fakes.notes).toEqual([]);
  });

  it('a program inside the folder waits for the Review, and only the user’s click starts it', async () => {
    const clients = setup({ local: true });
    const b = buffer('main.rs');
    await clients.attach(b);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('needsReview');
    expect(world.port.starts).toBe(0);
    const key = clients.entryKeyOf(b.doc.key) ?? '';
    // A script cannot start it: only the user's click.
    await clients.review(key, { isTrusted: false });
    expect([world.port.confirms, world.port.starts]).toEqual([[], 0]);
    // The click records exactly the fingerprint the dialog showed, then starts once.
    void clients.review(key, { isTrusted: true });
    await tick();
    await tick();
    expect(world.port.confirms).toEqual(['fp']);
    expect(world.port.starts).toBe(1);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('server');
  });

  it('asks again when the command line changed since the Review showed it', async () => {
    const clients = setup({ local: true });
    const b = buffer('main.rs');
    await clients.attach(b);
    const key = clients.entryKeyOf(b.doc.key) ?? '';
    const port = world.port as unknown as { confirm: LspHostPort['confirm'] };
    port.confirm = async () => ({
      status: 'error',
      error: { kind: 'refused', code: 'launchChanged', message: 'changed' },
    });
    await clients.review(key, { isTrusted: true });
    expect(clients.stateOf(b.doc.key)?.kind).toBe('needsReview');
    expect(world.port.starts).toBe(0);
  });

  it('a Start refused because the language went off meanwhile is Off, and says nothing', async () => {
    const clients = setup({ local: true });
    const b = buffer('main.rs');
    await clients.attach(b);
    const key = clients.entryKeyOf(b.doc.key) ?? '';
    const port = world.port as unknown as { confirm: LspHostPort['confirm'] };
    port.confirm = async () => ({
      status: 'error',
      error: { kind: 'refused', code: 'switchedOff', message: 'off' },
    });
    world.errorCode = 'switchedOff';
    await clients.review(key, { isTrusted: true });
    expect(clients.stateOf(b.doc.key)?.kind).toBe('off');
    expect([world.port.starts, fakes.notes]).toEqual([0, []]);
  });

  it('a Start whose confirmation cannot be kept says why, once: the server never ran', async () => {
    const clients = setup({ local: true });
    const b = buffer('main.rs');
    await clients.attach(b);
    const key = clients.entryKeyOf(b.doc.key) ?? '';
    const port = world.port as unknown as { confirm: LspHostPort['confirm'] };
    port.confirm = async () => ({
      status: 'error',
      error: { kind: 'storage', code: null, message: 'the database is locked' },
    });
    await clients.review(key, { isTrusted: true });
    expect(clients.stateOf(b.doc.key)).toEqual({
      kind: 'error',
      code: 'storage',
      message: 'the database is locked',
    });
    expect(fakes.notes).toEqual(['rust-analyzer did not start: the database is locked']);
    expect(world.port.starts).toBe(0);
  });

  it('starts nothing in an untrusted folder; Trust this folder asks, and a trust starts it', async () => {
    const clients = setup({ trusted: false });
    const b = buffer('main.rs');
    await clients.attach(b);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('untrusted');
    expect(world.port.starts).toBe(0);
    const key = clients.entryKeyOf(b.doc.key) ?? '';
    clients.trust(key, { isTrusted: false });
    expect(fakes.asked).toEqual([]);
    clients.trust(key, { isTrusted: true });
    expect(fakes.asked.map((a) => a.slice(0, 2))).toEqual([['p1', 'lsp']]);
    // Another project's trust is none of its.
    await trusts('p2', true);
    expect(world.port.previews).toBe(1);
    world.trusted = true;
    await trusts('p1', true);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('server');
    expect(world.port.starts).toBe(1);
  });

  it('a trust given while its server runs leaves it running', async () => {
    const clients = setup();
    const b = buffer('main.rs');
    void clients.attach(b);
    for (let i = 0; i < 3; i++) await tick();
    expect(clients.stateOf(b.doc.key)?.kind).toBe('server');
    await trusts('p1', true);
    expect([world.port.starts, world.port.stops]).toEqual([1, []]);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('server');
  });

  it('a project-local server of an untrusted folder asks for trust first, then for the Review', async () => {
    const clients = setup({ trusted: false, local: true });
    const b = buffer('main.rs');
    await clients.attach(b);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('untrusted');
    world.trusted = true;
    await trusts('p1', true);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('needsReview');
    expect(world.port.starts).toBe(0);
  });

  it('waits while its server is not there, and starts when it is', async () => {
    const clients = setup({ errorCode: 'notInstalled' });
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

  it('a language switched off meanwhile is Off, and never asks', async () => {
    const clients = setup({ errorCode: 'switchedOff', local: true });
    const b = buffer('main.rs');
    await clients.attach(b);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('off');
    expect([world.port.starts, world.port.confirms]).toEqual([0, []]);
  });

  it('does nothing for a language that is off, for files it does not know, or outside a project', async () => {
    const clients = setup();
    fakes.on = [];
    await clients.attach(buffer('main.rs'));
    await clients.attach(buffer('notes.txt'));
    fakes.on = ['rust'];
    await clients.attach(buffer('main.rs', { kind: 'attachments', path: 'C:\\att' }));
    await clients.attach(buffer('added.rs', { kind: 'addedDir', path: 'C:\\added' }));
    expect(world.port.previews).toBe(0);
    expect(world.port.starts).toBe(0);
  });
});

describe('the references of a name (Shift+F12)', () => {
  const at = (line: number, from: number, to: number) => ({
    start: { line, character: from },
    end: { line, character: to },
  });

  it('opens the list at once and fills it with the places in the folder, by file and line', async () => {
    const clients = setup();
    fakes.disk.set('c:\\proj\\src\\lib.rs', 'pub fn helper() {}\n// helper');
    fakes.disk.set('c:\\proj\\main.rs', 'fn main() { helper(); }');
    let answer: (v: unknown) => void = () => undefined;
    const asked = new Promise((r) => (answer = r));
    const done = clients.references({ kind: 'project', id: 'p1' }, 'helper', () => asked as never);
    expect(references.status).toBe('looking');
    expect(fakes.panels).toEqual([['files', { list: 'references' }]]);
    answer([
      { uri: 'file:///C:/proj/src/lib.rs', range: at(1, 3, 9) },
      { uri: 'file:///C:/proj/main.rs', range: at(0, 12, 18) },
      { uri: 'file:///C:/proj/src/lib.rs', range: at(0, 7, 13) },
      // Outside the folder's roots: the guard does not resolve it.
      { uri: 'file:///C:/elsewhere/x.rs', range: at(0, 0, 1) },
      { uri: 'file:///C:/proj/main.rs', range: at(0, 12, 18) },
    ]);
    await done;
    expect(references.status).toBe('done');
    expect(references.title).toBe('helper');
    expect(references.items.map((r) => [r.target.path, r.line, r.columns, r.text])).toEqual([
      ['main.rs', 1, [12, 18], 'fn main() { helper(); }'],
      ['src/lib.rs', 1, [7, 13], 'pub fn helper() {}'],
      ['src/lib.rs', 2, [3, 9], '// helper'],
    ]);
  });

  it('says why when the server fails, and an older answer never replaces a newer search', async () => {
    const clients = setup();
    await clients.references({ kind: 'project', id: 'p1' }, 'x', async () => {
      throw new Error('request timed out');
    });
    expect([references.status, references.error]).toEqual(['failed', 'request timed out']);
    let late: (v: unknown) => void = () => undefined;
    const first = clients.references(
      { kind: 'project', id: 'p1' },
      'old',
      () => new Promise((r) => (late = r)) as never,
    );
    await clients.references({ kind: 'project', id: 'p1' }, 'new', async () => []);
    late([{ uri: 'file:///C:/proj/main.rs', range: at(0, 0, 1) }]);
    await first;
    expect([references.title, references.status, references.items]).toEqual(['new', 'done', []]);
  });

  it('Try again asks the server once more, for the same name', async () => {
    const clients = setup();
    fakes.disk.set('c:\\proj\\main.rs', 'fn main() { helper(); }');
    let asks = 0;
    await clients.references({ kind: 'project', id: 'p1' }, 'helper', async () => {
      asks++;
      if (asks === 1) throw new Error('request timed out');
      return [{ uri: 'file:///C:/proj/main.rs', range: at(0, 12, 18) }];
    });
    expect(references.status).toBe('failed');
    references.again?.();
    for (let i = 0; i < 5; i++) await tick();
    expect([asks, references.title, references.status]).toEqual([2, 'helper', 'done']);
    expect(references.items.map((r) => [r.target.path, r.line])).toEqual([['main.rs', 1]]);
    references.clear();
    expect(references.again).toBeNull();
  });
});

describe('a language that is switched', () => {
  it('on: files that are open get its server; off: it ends, at once', async () => {
    const clients = setup();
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
    const clients = setup();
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
      const clients = setup();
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
      await trusts('p1', false);
      expect(world.port.stops).toEqual(['h1']);
      expect([clients.stateOf(ts.doc.key)?.kind, clients.stateOf(js.doc.key)?.kind]).toEqual([
        'untrusted',
        'untrusted',
      ]);
    });
  });

  it('a file that is opened while the languages are read is attached once', async () => {
    const clients = setup();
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
    const clients = setup();
    const b = buffer('main.rs');
    void clients.attach(b);
    for (let i = 0; i < 3; i++) await tick();
    world.trusted = false;
    await trusts('another', false);
    expect(world.port.stops).toEqual([]);
    await trusts('p1', false);
    expect(world.port.stops).toEqual(['h1']);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('untrusted');
    world.trusted = true;
    await trusts('p1', true);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('server');
    expect(world.port.starts).toBe(2);
  });
});

describe('what Settings says of a language', () => {
  async function running() {
    const clients = setup();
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
