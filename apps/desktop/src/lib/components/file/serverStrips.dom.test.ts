// The language server's strips and the Review: what a file's language server waits
// for shows in Edit, with one action each; the Review shows exactly what would run and where, and
// only a single click of the user's, once it was on screen for 700 ms, starts it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { READ_MS } from '@monolith/design-system/gate';
import type { TabRef } from '$lib/layout/strip';
import { activeLsp } from '$lib/workspace/lsp/active.svelte';
import type { FolderState, LspClients } from '$lib/workspace/lsp/clients.svelte';
import type { LaunchPreview } from '$lib/workspace/lsp/port';
import type { FileDoc } from '$lib/workspace/store.svelte';
import { $, all, cleanup, click, settle, show, trusted } from '@monolith/design-system/dom';
import ServerReview from '../workspace/lsp/ServerReview.svelte';
import FileStrip from './FileStrip.svelte';

const KEY = 'rust|p1|';
const preview: LaunchPreview = {
  launch: {
    server: 'rust-analyzer',
    name: 'rust-analyzer',
    program: 'C:\\src\\atlas\\tools\\rust analyzer.exe',
    args: ['--log', 'C:\\src\\atlas\\ra.log'],
    envAdditions: [],
    version: null,
    source: 'found',
  },
  fingerprint: 'fp1',
  folder: 'C:\\src\\atlas',
  trusted: true,
  confirmed: false,
  projectLocal: true,
  needsConfirm: true,
};

let state: FolderState | null = null;
const calls: string[] = [];
/** Who clicked: the clients act only on the user's own. */
const by = (e: Event) => (e.isTrusted === true ? 'user' : 'script');
const clients = {
  states: { get: (key: string) => (key === KEY ? state : undefined) },
  stateOf: () => state,
  entryKeyOf: () => KEY,
  restart: (key: string, e: Event) => void calls.push(`restart ${key} ${by(e)}`),
  showOutput: (key: string, e: Event) => void calls.push(`output ${key} ${by(e)}`),
  trust: (key: string, e: Event) => void calls.push(`trust ${key} ${by(e)}`),
  review: async (key: string, e: Event) => void calls.push(`review ${key} ${by(e)}`),
} as unknown as LspClients;

const tab = { id: 'file:main', kind: 'file', title: 'main.rs', target: null } as unknown as TabRef;
const doc = {
  key: 'file:main',
  name: 'main.rs',
  status: 'ready',
  isDirty: false,
  conflict: null,
  deleted: false,
  askOverwrite: false,
  saveError: null,
  lossy: false,
  access: 'writable',
  comparing: false,
  meta: null,
  root: null,
} as unknown as FileDoc;

const strip = () => document.querySelector<HTMLElement>('[data-file-strip]');
const button = (action: string) => $(`[data-strip-do="${action}"]`);

beforeEach(() => {
  calls.length = 0;
  activeLsp.clients = clients;
  activeLsp.reviewing = null;
});
afterEach(async () => {
  await cleanup();
  activeLsp.clients = null;
  vi.useRealTimers();
});

describe('the strips of a language server', () => {
  it('stopped: its name, Output and Restart, each the user’s own click', async () => {
    state = {
      kind: 'server',
      server: { status: 'crashed', name: 'rust-analyzer' },
    } as unknown as FolderState;
    show(FileStrip, { tab, doc, mode: 'edit' });
    expect(strip()?.dataset.fileStrip).toBe('serverStopped');
    expect(strip()?.textContent).toContain('rust-analyzer stopped.');
    expect(strip()?.getAttribute('role')).toBe('status');
    await click(button('output'));
    await trusted(button('restart'));
    expect(calls).toEqual([`output ${KEY} script`, `restart ${KEY} user`]);
  });

  it('untrusted: Trust this folder', async () => {
    state = { kind: 'untrusted', preview: { ...preview, trusted: false } };
    show(FileStrip, { tab, doc, mode: 'edit' });
    expect(strip()?.textContent).toContain('Code intelligence needs trust in this folder.');
    await trusted(button('trust'));
    expect(calls).toEqual([`trust ${KEY} user`]);
  });

  it('a program in the folder: Review opens the dialog', async () => {
    state = { kind: 'needsReview', preview };
    show(FileStrip, { tab, doc, mode: 'edit' });
    expect(strip()?.textContent).toContain('rust-analyzer would run a program from this folder.');
    await click(button('review'));
    expect(activeLsp.reviewing).toBe(KEY);
  });

  it('shows only in Edit', () => {
    state = { kind: 'needsReview', preview };
    show(FileStrip, { tab, doc, mode: 'preview' });
    expect(strip()).toBeNull();
  });

  it('a server that runs, or a language that is off, says nothing', () => {
    state = { kind: 'off' };
    show(FileStrip, { tab, doc, mode: 'edit' });
    expect(strip()).toBeNull();
  });

  it('a Start that failed after the Review is not "stopped": that server never ran', () => {
    state = { kind: 'error', code: 'storage', message: 'the database is locked' };
    show(FileStrip, { tab, doc, mode: 'edit' });
    expect(strip()).toBeNull();
  });
});

describe('the Review', () => {
  it('shows exactly what would run and where, and starts only on a settled click of the user', async () => {
    state = { kind: 'needsReview', preview };
    activeLsp.reviewing = KEY;
    show(ServerReview, {});
    await settle();
    expect($('[role="dialog"]').textContent).toContain('Start rust-analyzer?');
    expect($('[data-lsp-program]').textContent).toBe(
      '"C:\\src\\atlas\\tools\\rust analyzer.exe" --log C:\\src\\atlas\\ra.log',
    );
    expect($('[data-lsp-folder]').textContent).toBe('C:\\src\\atlas');
    const start = $('[data-lsp-start]') as HTMLButtonElement;
    // Too soon, and a script's click: nothing.
    await trusted(start);
    await click(start);
    expect(calls).toEqual([]);
    await new Promise((r) => setTimeout(r, READ_MS + 50));
    await settle();
    await click(start);
    expect(calls).toEqual([]);
    await trusted(start);
    expect(calls).toEqual([`review ${KEY} user`]);
    expect(activeLsp.reviewing).toBeNull();
  });

  it('Cancel starts nothing; a launch that needs no Review any more closes it', async () => {
    state = { kind: 'needsReview', preview };
    activeLsp.reviewing = KEY;
    show(ServerReview, {});
    await settle();
    const cancel = all('button').find((b) => b.textContent?.trim() === 'Cancel');
    if (!cancel) throw new Error('no Cancel');
    await click(cancel);
    expect([calls, activeLsp.reviewing]).toEqual([[], null]);
    // It started meanwhile (or the folder lost its trust): nothing is left to review.
    state = { kind: 'checking' };
    activeLsp.reviewing = KEY;
    await settle();
    expect(activeLsp.reviewing).toBeNull();
    expect(all('[role="dialog"]')).toEqual([]);
  });
});
