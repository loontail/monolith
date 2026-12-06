// Every state of a language's row.

import { describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import { format, type MessageKey, type Params } from '$lib/i18n/index.svelte';
import type { LspLanguage, LspOverview } from '$lib/lsp/port';
import { broughtWith, languageOrder, languageRows, type LanguageRow, type RowFacts } from './rows';

const t = (key: MessageKey, params?: Params) => format(en[key], params);

function language(id: string, over: Partial<LspLanguage> = {}): LspLanguage {
  return {
    id,
    server: id === 'rust' ? 'rust-analyzer' : `${id}-server`,
    name: id === 'rust' ? 'rust-analyzer' : `${id}-server`,
    state: 'notInstalled',
    installing: false,
    on: false,
    version: null,
    available: null,
    found: null,
    sizeOnDisk: 0,
    needs: null,
    offer: {
      version: '2026-11-23',
      licence: 'MIT',
      offList: [],
      source: 'somewhere',
      size: 10,
      node: null,
      command: null,
    },
    ...over,
  };
}

const installed = { state: 'installed', on: true, version: '1.0', sizeOnDisk: 50_331_648 } as const;
const quiet: RowFacts = { progress: {}, failures: {}, switching: {}, health: () => null };

function row(view: LspLanguage, facts: Partial<RowFacts> = {}, others: LspLanguage[] = []): LanguageRow {
  const rows = languageRows(t, { languages: [view, ...others] }, [view.id], { ...quiet, ...facts });
  return rows[0] as LanguageRow;
}
/** What is seen of a row: its second line, its button, its switch. */
const seen = ({ detail, button, on }: LanguageRow) => [detail?.text ?? null, button, on];

describe('a language’s row', () => {
  it('not installed: Install, and nothing to switch', () => {
    expect(seen(row(language('python')))).toEqual([null, 'install', null]);
  });

  it('installed: its switch', () => {
    expect(seen(row(language('python', installed)))).toEqual([null, null, true]);
  });

  it('found on this PC: where from, and its switch', () => {
    const found = (via: 'rustup' | 'path' | 'folder' | 'npmGlobal', path = 'C:\\x\\rust-analyzer.exe') =>
      row(language('rust', { state: 'found', found: { server: 'rust-analyzer', path, via } })).detail?.text;
    expect(found('rustup')).toBe('Found: rust-analyzer from rustup');
    expect(found('path')).toBe('Found: rust-analyzer from PATH');
    expect(found('npmGlobal')).toBe('Found: rust-analyzer from npm');
    expect(found('folder', 'C:\\Program Files\\LLVM\\bin\\clangd.exe')).toBe(
      'Found: rust-analyzer from C:\\Program Files\\LLVM\\bin',
    );
    const off = language('rust', {
      state: 'found',
      found: { server: 'rust-analyzer', path: 'C:\\x', via: 'path' },
    });
    expect(row(off).on).toBe(false);
    expect(row({ ...off, on: true }).on).toBe(true);
  });

  it('a newer pinned version: Update beside the switch', () => {
    expect(seen(row(language('rust', { ...installed, available: '2026-12-01' })))).toEqual([
      '2026-12-01 is available',
      'update',
      true,
    ]);
  });

  it('off and downloaded: its size and Remove, once no other language uses the server', () => {
    const off = language('css', { ...installed, on: false, server: 'web' });
    expect(seen(row(off))).toEqual(['48 MB', 'remove', false]);
    const shared = language('html', { ...installed, server: 'web' });
    expect(seen(row(off, {}, [shared]))).toEqual([null, null, false]);
    // The other one is on its way off.
    expect(row(off, { switching: { html: false } }, [shared]).button).toBe('remove');
    // A server nobody uses is removed, not updated; one that a language still uses is updated.
    const old = { ...off, available: '2026-12-01' };
    expect(seen(row(old))).toEqual(['48 MB', 'remove', false]);
    expect(seen(row(old, {}, [{ ...shared, available: '2026-12-01' }]))).toEqual([
      '2026-12-01 is available',
      'update',
      false,
    ]);
  });

  it('on its way: how far it is, for every language of the server', () => {
    const progress = { web: { phase: 'downloading', received: 1, total: 4 } } as const;
    const a = row(language('css', { server: 'web' }), { progress });
    expect([a.progress?.received, a.button, a.on]).toEqual([1, null, null]);
    expect(row(language('html', { ...installed, server: 'web' }), { progress }).progress).not.toBeNull();
    // Started by another page: no figures.
    expect(row(language('css', { installing: true })).progress).toEqual({
      phase: 'installing',
      received: 0,
      total: 0,
    });
  });

  it('a switch on its way is where it goes', () => {
    expect(row(language('css', installed), { switching: { css: false } }).on).toBe(false);
  });

  it('says what went wrong, and what can be done', () => {
    const failed = (what: 'install' | 'switch' | 'remove', over: Partial<LspLanguage> = {}) =>
      row(language('css', over), { failures: { css: { what, reason: 'disk full' } } });
    expect(seen(failed('install'))).toEqual(['Not installed: disk full', 'tryAgain', null]);
    expect(seen(failed('install', installed))).toEqual(['Not installed: disk full', 'tryAgain', true]);
    expect(seen(failed('switch', installed))).toEqual(['Not saved: disk full', null, true]);
    expect(seen(failed('remove', { ...installed, on: false }))).toEqual([
      'Not removed: disk full',
      'remove',
      false,
    ]);
    expect(failed('switch', installed).detail?.tone).toBe('error');
  });

  it('needs a program that is not there', () => {
    const go = { program: 'go', min: '1.27.0', page: 'https://go.dev/doc/install' };
    expect(seen(row(language('go', { needs: go })))).toEqual(['Needs Go 1.27 or newer', 'howTo', null]);
    // To run, any version does.
    expect(seen(row(language('go', { ...installed, needs: { ...go, min: '0' } })))).toEqual([
      'Needs Go',
      'howTo',
      true,
    ]);
    // Monolith brings a Node.js itself.
    const node = { program: 'node', min: '22.22.2', page: 'https://nodejs.org/en/download' };
    expect(seen(row(language('css', { ...installed, needs: node })))).toEqual([
      'Needs Node.js 22.22.2 or newer',
      'install',
      true,
    ]);
  });

  it('a server that keeps ending: how often, and Try again', () => {
    const at = (health: ReturnType<RowFacts['health']>, over: Partial<LspLanguage> = installed) =>
      row(language('rust', over), { health: () => health });
    expect(seen(at({ kind: 'crashed', crashes: 3 }))).toEqual(['Stopped after 3 crashes', 'restart', true]);
    expect(at({ kind: 'crashed', crashes: 1 }).detail?.text).toBe('Stopped after 1 crash');
    expect(seen(at({ kind: 'failed', reason: 'initialize: no answer' }))).toEqual([
      'initialize: no answer',
      'restart',
      true,
    ]);
    expect(seen(at({ kind: 'tampered' }))).toEqual([
      'The files of rust-analyzer changed since they were installed',
      'install',
      true,
    ]);
    // Switched off, it is not asked to run.
    expect(at({ kind: 'crashed', crashes: 3 }, { ...installed, on: false }).button).toBe('remove');
  });
});

describe('the list', () => {
  const ids = (o: LspOverview) => languageOrder(o);

  it('has what is there first, then the drawn order, then names', () => {
    const all = ['zig', 'go', 'cpp', 'svelte', 'python', 'rust', 'typescript', 'c'].map((id) => language(id));
    expect(ids({ languages: all })).toEqual([
      'rust',
      'typescript',
      'svelte',
      'python',
      'go',
      'c',
      'cpp',
      'zig',
    ]);
    const some = all.map((l) => (['zig', 'go'].includes(l.id) ? { ...l, ...installed } : l));
    expect(ids({ languages: some }).slice(0, 3)).toEqual(['go', 'zig', 'rust']);
    const found = all.map((l) => (l.id === 'c' ? { ...l, state: 'found' as const } : l));
    expect(ids({ languages: found })[0]).toBe('c');
  });

  it('keeps its order while the page is open', () => {
    const before = { languages: [language('rust'), language('python')] };
    const order = languageOrder(before);
    const now = { languages: [language('rust'), language('python', installed), language('zig')] };
    expect(languageRows(t, now, order, quiet).map((r) => r.id)).toEqual(['rust', 'python', 'zig']);
  });

  it('an install names every language it brings', () => {
    const web = { server: 'web' };
    const overview = { languages: [language('css', web), language('html', web), language('rust')] };
    expect(broughtWith(overview, 'html')).toEqual(['HTML', 'CSS']);
    expect(broughtWith(overview, 'rust')).toEqual(['Rust']);
  });
});
