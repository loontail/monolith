// @vitest-environment happy-dom
// When a language server starts (W4-10): after the install prompt's own gate, only in a
// trusted folder, only after the user's Start (L16), and one per launch and folder. The host
// port is fake-lsp's when it is built; here it counts starts and never spawns.

import { EditorState } from '@codemirror/state';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Buffer } from '$lib/workspace/editor/buffer';
import type { LaunchPreview, LspHostPort } from './port';

const fakes = vi.hoisted(() => ({
  prompted: [] as string[],
  lspListeners: [] as (() => void)[],
  notes: [] as string[],
  settings: { rust: { enabled: true } } as Record<string, { enabled?: boolean; formatOnSave?: boolean }>,
}));

vi.mock('$lib/stores', () => ({
  app: { chat: () => null },
  layout: { key: 'p1', open: () => undefined },
  links: { request: () => true },
  lsp: { listen: (l: () => void) => fakes.lspListeners.push(l) },
  lspPrompts: { fileOpened: async (language: string) => void fakes.prompted.push(language) },
  notices: { push: (_k: string, text: string) => fakes.notes.push(text) },
  worktrees: { ensure: async () => undefined, byId: new Map() },
}));
vi.mock('$lib/workspace', () => ({ parseOpenedText: () => null, workspace: {} }));
vi.mock('$lib/workspace/files', () => ({ files: { docs: new Map(), roots: async () => [] } }));
vi.mock('./settings.svelte', () => ({
  languageSettings: {
    load: async () => undefined,
    enabled: (l: string) => fakes.settings[l]?.enabled !== false,
    formatOnSave: (l: string) => fakes.settings[l]?.formatOnSave === true,
    listen: () => () => undefined,
  },
}));

const { LspClients } = await import('./clients.svelte');
const { useHostPort } = await import('./port');

type World = {
  port: LspHostPort & { starts: number; previews: number; confirms: string[] };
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
    async stop() {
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

beforeEach(() => {
  fakes.prompted.length = 0;
  fakes.notes.length = 0;
  fakes.settings = { rust: { enabled: true } };
});

describe('starting language servers', () => {
  it('asks the first-open prompt, and starts nothing before the confirmation', async () => {
    const clients = setup();
    const b = buffer('main.rs');
    await clients.attach(b);
    expect(fakes.prompted).toEqual(['rust']);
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

  it('waits while nothing is installed, and starts after an install', async () => {
    const clients = setup({ confirmed: true, errorCode: 'notConfigured' });
    const b = buffer('main.rs');
    await clients.attach(b);
    expect(clients.stateOf(b.doc.key)?.kind).toBe('notConfigured');
    expect(world.port.starts).toBe(0);
    world.errorCode = null;
    // The manager's overview after a download (W4-12's store calls its listeners).
    for (const l of fakes.lspListeners) l();
    await tick();
    await tick();
    expect(clients.stateOf(b.doc.key)?.kind).toBe('server');
  });

  it('does nothing for a language that is off, for files it does not know, or outside a project', async () => {
    const clients = setup({ confirmed: true });
    fakes.settings = { rust: { enabled: false } };
    await clients.attach(buffer('main.rs'));
    await clients.attach(buffer('notes.txt'));
    fakes.settings = {};
    await clients.attach(buffer('main.rs', { kind: 'attachments', path: 'C:\\att' }));
    await clients.attach(buffer('added.rs', { kind: 'addedDir', path: 'C:\\added' }));
    expect(fakes.prompted).toEqual([]);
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
