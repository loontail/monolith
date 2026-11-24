import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseQuickQuery, recentFiles, rememberFile, RECENT_CAP, segments, splitPath } from './quickOpen';

describe('quick open queries (W4-05)', () => {
  it('reads files, lines and columns', () => {
    expect(parseQuickQuery(' main.rs ')).toEqual({
      kind: 'files',
      text: 'main.rs',
      line: null,
      column: null,
    });
    expect(parseQuickQuery('src\\main.rs:42')).toEqual({
      kind: 'files',
      text: 'src/main.rs',
      line: 42,
      column: null,
    });
    expect(parseQuickQuery('main.rs:42:7')).toMatchObject({ line: 42, column: 7 });
    expect(parseQuickQuery('./a b')).toMatchObject({ kind: 'files', text: 'a b' });
    expect(parseQuickQuery(':12')).toEqual({ kind: 'line', line: 12, column: null });
    expect(parseQuickQuery(':12:3')).toEqual({ kind: 'line', line: 12, column: 3 });
    expect(parseQuickQuery(':')).toEqual({ kind: 'line', line: null, column: null });
    expect(parseQuickQuery(':x')).toEqual({ kind: 'line', line: null, column: null });
  });

  it('turns a pasted absolute path inside the root into the relative one', () => {
    const q = parseQuickQuery('C:\\src\\Proj\\crates\\a.rs:9', 'C:\\src\\proj');
    expect(q).toEqual({ kind: 'files', text: 'crates/a.rs', line: 9, column: null });
    expect(parseQuickQuery('D:\\other\\a.rs', 'C:\\src\\proj')).toMatchObject({ text: 'D:/other/a.rs' });
  });

  it('splits paths and highlights runs', () => {
    expect(splitPath('src/lib/main.rs')).toEqual({ dir: 'src/lib/', name: 'main.rs' });
    expect(splitPath('Cargo.toml')).toEqual({ dir: '', name: 'Cargo.toml' });
    expect(segments('main.rs', [8, 9, 10], 8)).toEqual([
      { text: 'mai', hit: true },
      { text: 'n.rs', hit: false },
    ]);
    expect(segments('ab', [])).toEqual([{ text: 'ab', hit: false }]);
    expect(segments('', [1])).toEqual([]);
  });
});

describe('recent files', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the latest first, once each, per project, capped', () => {
    rememberFile('p1', { base: 'C:\\p', path: 'a.rs' });
    rememberFile('p1', { base: 'C:\\p', path: 'b.rs' });
    rememberFile('p1', { base: 'c:\\P', path: 'A.rs' });
    rememberFile('p2', { base: 'C:\\q', path: 'x.rs' });
    expect(recentFiles('p1').map((f) => f.path)).toEqual(['A.rs', 'b.rs']);
    expect(recentFiles('p2').map((f) => f.path)).toEqual(['x.rs']);
    for (let i = 0; i < RECENT_CAP + 5; i++) rememberFile('p1', { base: 'C:\\p', path: `f${i}` });
    expect(recentFiles('p1')).toHaveLength(RECENT_CAP);
    expect(recentFiles('p1')[0]?.path).toBe(`f${RECENT_CAP + 4}`);
  });
});
