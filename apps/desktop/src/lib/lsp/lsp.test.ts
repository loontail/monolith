import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Result } from '$lib/runtime/types';
import { languageName, megabytes, sizeLabel } from './languages';
import type { LspLanguage, LspOverview, LspPort, LspProgress } from './port';
import { LspStore } from './store.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const err = (code: string, message: string): Result<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message },
});
const trusted = { isTrusted: true };
const scripted = { isTrusted: false };

function language(over: Partial<LspLanguage> = {}): LspLanguage {
  return {
    id: 'python',
    server: 'basedpyright',
    name: 'basedpyright',
    state: 'notInstalled',
    installing: false,
    on: false,
    version: null,
    available: null,
    found: null,
    sizeOnDisk: 0,
    needs: null,
    offer: {
      version: '1.40.2',
      licence: 'MIT',
      offList: [],
      source: 'the npm registry (basedpyright)',
      size: 100,
      node: null,
      command: null,
    },
    ...over,
  };
}

const overview = (...languages: LspLanguage[]): LspOverview => ({ languages });
const installed = language({ state: 'installed', on: true, version: '1.40.2' });

function setup(first: LspOverview = overview(language())) {
  const port = {
    overview: vi.fn<LspPort['overview']>(async () => ok(first)),
    set: vi.fn<LspPort['set']>(async (id, on) => ok(overview(language({ id, on, state: 'installed' })))),
    install: vi.fn<LspPort['install']>(async () => ok(overview(installed))),
    cancel: vi.fn<LspPort['cancel']>(async () => ok(true)),
    remove: vi.fn<LspPort['remove']>(async () => ok(overview(language()))),
  };
  return { port, store: new LspStore(() => port) };
}

describe('language servers: nothing without a click (C12)', () => {
  it('reading the languages only reads', async () => {
    const { port, store } = setup();
    await Promise.all([store.load(), store.load()]);
    expect(port.overview).toHaveBeenCalledOnce();
    for (const call of ['set', 'install', 'cancel', 'remove'] as const)
      expect(port[call]).not.toHaveBeenCalled();
    expect(store.language('python')?.name).toBe('basedpyright');
    expect(store.language('rust')).toBeNull();
    await store.ensure();
    expect(port.overview).toHaveBeenCalledOnce();
  });

  it('refuses what is not the user’s click', async () => {
    const { port, store } = setup();
    await store.load();
    expect(await store.install('python', scripted)).toBe(false);
    expect(await store.set('python', true, scripted)).toBe(false);
    await store.remove('python', scripted);
    await store.cancel('python', scripted);
    for (const call of ['set', 'install', 'cancel', 'remove'] as const)
      expect(port[call]).not.toHaveBeenCalled();
  });

  it('the app calls the network command only from click handlers (source scan)', () => {
    const sources = import.meta.glob(['/src/lib/**/*.ts', '/src/lib/**/*.svelte', '!/src/lib/**/*.test.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    const calls: string[] = [];
    for (const [file, text] of Object.entries(sources)) {
      const rel = file.replace('/src/lib/', '');
      if (rel !== 'lsp/port.ts' && rel !== 'ipc/bindings.ts')
        expect(/commands\.lsp(Install|LanguageSet|Remove)\b/.test(text), rel).toBe(false);
      for (const line of text.split('\n'))
        if (/\blsp\.install\(/.test(line)) calls.push(`${rel}: ${line.trim()}`);
    }
    // Both take the event of the click they are called from.
    expect(calls).toEqual([
      'components/settings/editor/InstallDialog.svelte: if (language !== null) void lsp.install(language, event);',
      'components/settings/editor/LanguageRow.svelte: void lsp.install(id, event);',
    ]);
    expect(sources['/src/lib/components/settings/editor/InstallDialog.svelte']).toContain(
      'onclick={install}',
    );
    expect(sources['/src/lib/components/settings/editor/LanguageRow.svelte']).toContain('onclick={press}');
  });
});

describe('what the user does', () => {
  it('an install shows how far it is, and then what there is', async () => {
    const { port, store } = setup();
    await store.load();
    let finish: (r: Result<LspOverview>) => void = () => {};
    let tell: (p: LspProgress) => void = () => {};
    port.install.mockImplementationOnce((_id, onProgress) => {
      tell = onProgress;
      return new Promise((resolve) => (finish = resolve));
    });
    const done = store.install('python', trusted);
    expect(store.progress).toEqual({ basedpyright: { phase: 'downloading', received: 0, total: 100 } });
    tell({ phase: 'downloading', received: 50, total: 100 });
    expect(store.progress.basedpyright?.received).toBe(50);
    // Another click, on this language or on one that shares its server, starts nothing.
    expect(await store.install('python', trusted)).toBe(false);
    await store.cancel('python', trusted);
    expect(port.cancel).toHaveBeenCalledWith('python');
    finish(ok(overview(installed)));
    expect(await done).toBe(true);
    expect(store.progress).toEqual({});
    expect(store.language('python')?.on).toBe(true);
    expect(port.install).toHaveBeenCalledOnce();
  });

  it('one that failed says why until the next action, one that was cancelled says nothing', async () => {
    const { port, store } = setup();
    await store.load();
    port.install.mockResolvedValueOnce(err('hashMismatch', 'the file does not match its pinned hash'));
    expect(await store.install('python', trusted)).toBe(false);
    expect(store.failures.python).toEqual({
      what: 'install',
      reason: 'the file does not match its pinned hash',
    });
    port.install.mockResolvedValueOnce(err('cancelled', 'cancelled'));
    expect(await store.install('python', trusted)).toBe(false);
    expect(store.failures).toEqual({});
    // Without words of its own, its code.
    port.remove.mockResolvedValueOnce(err('busy', ''));
    await store.remove('python', trusted);
    expect(store.failures.python).toEqual({ what: 'remove', reason: 'busy' });
    await store.remove('python', trusted);
    expect(store.failures).toEqual({});
  });

  it('a switch moves at once and goes back when it could not be', async () => {
    const { port, store } = setup(overview(installed));
    await store.load();
    const done = store.set('python', false, trusted);
    expect(store.switching).toEqual({ python: false });
    expect(await done).toBe(true);
    expect(store.switching).toEqual({});
    port.set.mockResolvedValueOnce(err('io', 'disk full'));
    expect(await store.set('python', true, trusted)).toBe(false);
    expect(store.failures.python).toEqual({ what: 'switch', reason: 'disk full' });
    expect(store.language('python')?.on).toBe(false);
  });

  it('says what could not be read, and reads it again', async () => {
    const { port, store } = setup();
    port.overview.mockResolvedValueOnce(err('io', 'the store is locked'));
    await store.load();
    expect(store.error?.message).toBe('the store is locked');
    await store.load();
    expect([store.error, store.language('python')?.id]).toEqual([null, 'python']);
  });

  it('tells who follows the languages what they were and are', async () => {
    const { store } = setup();
    const heard: [number, boolean | undefined][] = [];
    const off = store.listen((before, now) =>
      heard.push([before?.languages.length ?? 0, now.languages[0]?.on]),
    );
    await store.load();
    await store.install('python', trusted);
    off();
    await store.remove('python', trusted);
    expect(heard).toEqual([
      [0, false],
      [1, true],
    ]);
  });
});

describe('an install nobody here follows', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('is looked at until it is over', async () => {
    const { port, store } = setup(overview(language({ installing: true })));
    await store.load();
    await vi.advanceTimersByTimeAsync(1000);
    expect(port.overview).toHaveBeenCalledTimes(2);
    port.overview.mockResolvedValue(ok(overview(installed)));
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.language('python')?.state).toBe('installed');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(port.overview).toHaveBeenCalledTimes(3);
  });
});

describe('names and sizes', () => {
  it('are short', () => {
    expect(sizeLabel(18147240)).toBe('17 MB');
    expect(sizeLabel(4872862)).toBe('4.6 MB');
    expect(sizeLabel(523059)).toBe('511 KB');
    expect(sizeLabel(12)).toBe('12 B');
    expect(megabytes(4404019)).toBe('4.2');
    expect([languageName('svelte'), languageName('go'), languageName('zig-like')]).toEqual([
      'Svelte',
      'Go',
      'zig-like',
    ]);
  });
});
