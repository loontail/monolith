import { describe, expect, it, vi } from 'vitest';
import { en } from '$lib/i18n/en';
import { format } from '$lib/i18n/index.svelte';
import type { MessageKey } from '$lib/i18n/index.svelte';
import { languageList, sizeLabel } from './languages';
import { checksText, licenceNotice, rowStatus, statusText } from './model';
import type { LspOverview, LspPort, LspPrompt, LspServer } from './port';
import { LspPromptStore, LspStore, promptTitle } from './store.svelte';

const t = (key: MessageKey, params?: Readonly<Record<string, string | number>>) => format(en[key], params);
const ok = <T>(data: T) => ({ status: 'ok' as const, data });
const trusted = { isTrusted: true };
const scripted = { isTrusted: false };

function server(over: Partial<LspServer> = {}): LspServer {
  return {
    id: 'rust-analyzer',
    name: 'rust-analyzer',
    kind: 'server',
    languages: ['rust'],
    version: '2026-11-23',
    released: null,
    licence: 'MIT OR Apache-2.0',
    licenceUrl: 'https://example.invalid/LICENSE',
    licenceNote: null,
    licenceOnList: true,
    dependencyLicences: [],
    homepage: 'https://example.invalid',
    sourceKind: 'github',
    sourceLabel: 'GitHub releases of rust-lang/rust-analyzer',
    sourcePage: 'https://example.invalid/releases',
    hosts: ['github.com'],
    note: null,
    available: true,
    downloadSize: 18147240,
    verification: ['githubDigest'],
    runtime: null,
    installed: null,
    installing: false,
    found: [],
    update: null,
    ...over,
  };
}

function overview(servers: LspServer[]): LspOverview {
  return {
    platform: 'windows-x64',
    catalogReviewed: '2026-11-24',
    servers,
    languages: [],
    checkOnStart: false,
    lastCheck: null,
    diskUse: 0,
  };
}

function fakePort(servers: LspServer[] = [server()]) {
  const port = {
    available: true,
    overview: vi.fn(async () => ok(overview(servers))),
    install: vi.fn(
      async (
        _id: string,
        onProgress: (p: { phase: 'downloading'; received: number; total: number }) => void,
      ) => {
        onProgress({ phase: 'downloading', received: 50, total: 100 });
        return ok({ version: '1', origin: 'catalog', installedAt: 1, diskSize: 10, path: 'x', checks: [] });
      },
    ),
    installUpdate: vi.fn(async () =>
      ok({ version: '2', origin: 'update', installedAt: 1, diskSize: 10, path: 'x', checks: [] }),
    ),
    cancel: vi.fn(async () => ok(true)),
    remove: vi.fn(async () => ok(10)),
    checkUpdates: vi.fn(async () => ok([])),
    setCheckOnStart: vi.fn(async () => ok(null)),
    setChoice: vi.fn(async () => ok(null)),
    useInstalledNode: vi.fn(async () => ok(null)),
    prompt: vi.fn(async (language: string): Promise<{ status: 'ok'; data: LspPrompt }> =>
      ok({ language, ask: true, server: servers[0] ?? null, found: [], answer: null }),
    ),
    answerPrompt: vi.fn(async () => ok(null)),
  };
  return port;
}

const NETWORK = ['install', 'installUpdate', 'checkUpdates'] as const;

describe('language servers: no request without a click (C12)', () => {
  it('loading Settings reads the overview only', async () => {
    const port = fakePort();
    const store = new LspStore(
      () => port as unknown as LspPort,
      () => {},
      t,
    );
    await store.load();
    expect(port.overview).toHaveBeenCalledOnce();
    for (const m of NETWORK) expect(port[m]).not.toHaveBeenCalled();
    expect(store.servers.map((s) => s.id)).toEqual(['rust-analyzer']);
  });

  it('refuses downloads and checks that are not the user’s click', async () => {
    const port = fakePort();
    const store = new LspStore(
      () => port as unknown as LspPort,
      () => {},
      t,
    );
    await store.load();
    expect(await store.install('rust-analyzer', scripted)).toBe(false);
    expect(await store.installUpdate('rust-analyzer', scripted)).toBe(false);
    await store.checkUpdates(scripted);
    await store.remove('rust-analyzer', scripted);
    await store.setCheckOnStart(true, scripted);
    for (const m of [...NETWORK, 'remove', 'setCheckOnStart'] as const)
      expect(port[m]).not.toHaveBeenCalled();
  });

  it('a click downloads, shows progress, then reloads', async () => {
    const port = fakePort();
    const notes: string[] = [];
    const store = new LspStore(
      () => port as unknown as LspPort,
      (_k, text) => notes.push(text),
      t,
    );
    await store.load();
    const seen: number[] = [];
    port.install.mockImplementationOnce(async (_id, onProgress) => {
      onProgress({ phase: 'downloading', received: 50, total: 100 });
      seen.push(store.progress['rust-analyzer']?.received ?? -1);
      return ok({ version: '1', origin: 'catalog', installedAt: 1, diskSize: 10, path: 'x', checks: [] });
    });
    expect(await store.install('rust-analyzer', trusted)).toBe(true);
    expect(seen).toEqual([50]);
    expect(store.progress).toEqual({});
    expect(notes).toEqual(['rust-analyzer is installed.']);
    expect(port.overview).toHaveBeenCalledTimes(2);
  });

  it('a failed download is shown in the row and as a notice', async () => {
    const port = fakePort();
    port.install.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'hashMismatch', message: 'the file does not match the catalog’s hash' },
    } as never);
    const notes: string[] = [];
    const store = new LspStore(
      () => port as unknown as LspPort,
      (_k, text) => notes.push(text),
      t,
    );
    await store.load();
    expect(await store.install('rust-analyzer', trusted)).toBe(false);
    expect(store.failures['rust-analyzer']?.code).toBe('hashMismatch');
    expect(notes[0]).toContain('was not installed');
  });

  it('the stores call the network commands only from click handlers (source scan)', () => {
    const sources = import.meta.glob(['/src/lib/**/*.ts', '/src/lib/**/*.svelte', '!/src/lib/**/*.test.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    const files = Object.keys(sources);
    expect(files.length).toBeGreaterThan(100);
    for (const file of files) {
      const text = sources[file] ?? '';
      const rel = file.replace('/src/lib/', '');
      if (rel !== 'lsp/port.ts' && rel !== 'ipc/bindings.ts')
        expect(/commands\.lsp(Install|InstallUpdate|CheckUpdates)\b/.test(text), rel).toBe(false);
      // The store itself chains its own calls; ServerPromptHost forwards ServerPrompt's clicks.
      if (rel === 'lsp/store.svelte.ts') continue;
      for (const [i, line] of text.split('\n').entries()) {
        if (!/\blsp(Prompts)?\.(install|installUpdate|checkUpdates|answer)\(/.test(line)) continue;
        expect(/\bon(click|Answer)=/.test(line), `${rel}:${i + 1} must be a click handler`).toBe(true);
      }
    }
  });
});

describe('the first-open prompt', () => {
  it('asks once per language, and Download and use downloads on that click', async () => {
    const port = fakePort();
    const lsp = new LspStore(
      () => port as unknown as LspPort,
      () => {},
      t,
    );
    const prompts = new LspPromptStore(() => port as unknown as LspPort, lsp);
    await prompts.fileOpened('rust');
    expect(prompts.pending?.language).toBe('rust');
    expect(port.install).not.toHaveBeenCalled();
    await prompts.answer('download', scripted);
    expect(port.answerPrompt).not.toHaveBeenCalled();
    await prompts.answer('download', trusted);
    expect(port.answerPrompt).toHaveBeenCalledWith('rust', 'download', null);
    expect(port.install).toHaveBeenCalledOnce();
    expect(prompts.pending).toBeNull();
  });

  it('Never and Not now record the answer and download nothing', async () => {
    const port = fakePort();
    const lsp = new LspStore(
      () => port as unknown as LspPort,
      () => {},
      t,
    );
    const prompts = new LspPromptStore(() => port as unknown as LspPort, lsp);
    await prompts.fileOpened('rust');
    await prompts.answer('never', trusted);
    expect(port.answerPrompt).toHaveBeenCalledWith('rust', 'never', null);
    expect(port.install).not.toHaveBeenCalled();
    // The manager answers ask: false from now on (it persists the answer).
    port.prompt.mockResolvedValue(
      ok({ language: 'rust', ask: false, server: server(), found: [], answer: 'never' }),
    );
    await prompts.fileOpened('rust');
    expect(prompts.pending).toBeNull();
  });

  it('closing it keeps quiet for the rest of the run without an answer', async () => {
    const port = fakePort();
    const prompts = new LspPromptStore(
      () => port as unknown as LspPort,
      new LspStore(
        () => port as unknown as LspPort,
        () => {},
        t,
      ),
    );
    await prompts.fileOpened('rust');
    prompts.dismiss();
    await prompts.fileOpened('rust');
    expect(prompts.pending).toBeNull();
    expect(port.prompt).toHaveBeenCalledOnce();
    expect(port.answerPrompt).not.toHaveBeenCalled();
  });

  it('names the server, licence and size', () => {
    const p: LspPrompt = { language: 'rust', ask: true, server: server(), found: [], answer: null };
    expect(promptTitle(t, p)).toBe(
      'Install the Rust language server (rust-analyzer, MIT OR Apache-2.0, 17 MB)?',
    );
  });
});

describe('server rows', () => {
  it('derives the status from install, progress, failure and update', () => {
    const inst = { version: '1.0', origin: 'catalog', installedAt: 1, diskSize: 1, path: 'x', checks: [] };
    expect(rowStatus(server()).kind).toBe('notInstalled');
    expect(rowStatus(server({ available: false })).kind).toBe('unavailable');
    expect(rowStatus(server({ installed: inst })).kind).toBe('installed');
    expect(
      rowStatus(
        server({
          installed: inst,
          update: { kind: 'available', version: '1.1', verifiable: true, reason: null },
        }),
      ),
    ).toEqual({ kind: 'update', version: '1.1', verifiable: true });
    expect(rowStatus(server(), { phase: 'downloading', received: 25, total: 100 })).toEqual({
      kind: 'progress',
      phase: 'downloading',
      percent: 25,
    });
    expect(statusText(t, { kind: 'progress', phase: 'downloading', percent: 25 })).toBe('Downloading 25%');
    expect(rowStatus(server(), undefined, { kind: 'refused', code: 'x', message: 'boom' })).toEqual({
      kind: 'failed',
      message: 'boom',
    });
  });

  it('flags licences outside the list with the notice, before the download', () => {
    expect(licenceNotice(t, server())).toBeNull();
    const texlab = server({
      name: 'TexLab',
      licence: 'GPL-3.0-only',
      licenceOnList: false,
      sourceLabel: 'GitHub releases of latex-lsp/texlab',
    });
    expect(licenceNotice(t, texlab)).toBe(
      'TexLab is licensed under GPL-3.0-only, which is not one of the licences Dardanus itself ships under. It is downloaded from GitHub releases of latex-lsp/texlab and runs as a separate program.',
    );
    const bash = server({
      name: 'Bash Language Server',
      licence: 'MIT',
      licenceOnList: false,
      dependencyLicences: ['BlueOak-1.0.0'],
    });
    expect(licenceNotice(t, bash)).toContain('dependencies licensed under BlueOak-1.0.0');
    expect(checksText(t, server({ verification: ['githubDigest', 'minisign'] }))).toBe(
      'Verified with the pinned hash, GitHub’s digest, the publisher’s signature',
    );
  });

  it('formats sizes and language lists', () => {
    expect(sizeLabel(18147240)).toBe('17 MB');
    expect(sizeLabel(4872862)).toBe('4.6 MB');
    expect(sizeLabel(523059)).toBe('511 KB');
    expect(languageList(['c', 'cpp'])).toBe('C, C++');
    expect(languageList(['html', 'css', 'scss', 'less', 'json', 'jsonc'])).toBe('HTML, CSS, SCSS +3');
  });
});
