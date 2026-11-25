// @vitest-environment happy-dom
// Format on save with the real fake-lsp (W4-10): off by default, only where the user turned it
// on, never in a read-only file, and never over text typed while the server worked.

import { EditorState, type TransactionSpec } from '@codemirror/state';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Buffer } from '$lib/workspace/editor/buffer';
import { FakeLspPort, fakeLspExe, until } from './testkit';

const prefs = vi.hoisted(() => ({ current: {} as { enabled?: boolean; formatOnSave?: boolean } }));

vi.mock('$lib/stores', () => ({
  app: { chat: () => null },
  layout: { key: 'p1', open: () => undefined },
  links: { request: () => true },
  lsp: { listen: () => undefined },
  lspPrompts: { fileOpened: async () => undefined },
  notices: { push: () => 0 },
  worktrees: { ensure: async () => undefined, byId: new Map() },
}));
vi.mock('$lib/workspace', () => ({ parseOpenedText: () => null, workspace: {} }));
vi.mock('$lib/workspace/files', () => ({ files: { docs: new Map(), roots: async () => [] } }));
vi.mock('$lib/workspace/open', () => ({ openFile: () => null, jumps: { mark: () => undefined } }));
vi.mock('./settings.svelte', () => ({
  languageSettings: {
    load: async () => undefined,
    enabled: () => prefs.current.enabled !== false,
    formatOnSave: () => prefs.current.formatOnSave === true,
    listen: () => () => undefined,
  },
}));

const { LspClients } = await import('./clients.svelte');
const { useHostPort } = await import('./port');
const { lspSlot } = await import('./features');

const exe = fakeLspExe();
if (!exe && process.env.CI) throw new Error('fake-lsp is not built (cargo build -p fake-lsp).');
const MESSY = 'fn main() {   \n}';

async function served(p: { enabled?: boolean; formatOnSave?: boolean }, writable = true) {
  prefs.current = p;
  const dir = mkdtempSync(join(tmpdir(), 'monolith-fmt-'));
  const port = new FakeLspPort({ exe: exe ?? '', folder: dir });
  useHostPort(port);
  const clients = new LspClients();
  const b = {
    doc: {
      key: 'file:main.rs',
      name: 'main.rs',
      path: join(dir, 'main.rs'),
      root: { kind: 'project', path: dir },
      target: { scope: { kind: 'project', id: 'p1' }, base: dir, path: 'main.rs' },
      writable,
    },
    band: 'full',
    view: null,
    state: EditorState.create({ doc: MESSY, extensions: [lspSlot.of([])] }),
    apply(spec: TransactionSpec) {
      this.state = this.state.update(spec).state;
    },
  };
  const buffer = b as unknown as Buffer;
  void clients.attach(buffer);
  await until('the server', () => {
    const s = clients.stateOf(b.doc.key);
    return s?.kind === 'server' && s.server.status === 'running';
  });
  return {
    b,
    save: async () => {
      await clients.beforeSave(buffer);
      return b.state.doc.toString();
    },
    end: async () => {
      const s = clients.stateOf(b.doc.key);
      if (s?.kind === 'server') await s.server.stop();
      await port.dispose();
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    },
  };
}

(exe ? describe : describe.skip)('format on save', () => {
  it('is off by default, and formats only where the user turned it on', async () => {
    const off = await served({});
    expect(await off.save()).toBe(MESSY);
    await off.end();
    const on = await served({ formatOnSave: true });
    expect(await on.save()).toBe('fn main() {\n}\n');
    await on.end();
  });

  it('leaves a read-only file alone, and text typed while the server worked', async () => {
    const readOnly = await served({ formatOnSave: true }, false);
    expect(await readOnly.save()).toBe(MESSY);
    await readOnly.end();
    const racing = await served({ formatOnSave: true });
    const result = racing.save();
    racing.b.apply({ changes: { from: 0, insert: '// typed\n' } });
    expect(await result).toBe(`// typed\n${MESSY}`);
    await racing.end();
  });
});
