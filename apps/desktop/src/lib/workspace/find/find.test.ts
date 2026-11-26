import { describe, expect, it } from 'vitest';
import type { SearchLine } from '$lib/ipc/bindings';
import { clear, forget, recent, remember, RECENT_MAX, type RecentSearch } from './history';
import { comparePaths, type FoundFile, merge, replaceFiles } from './merge';
import { lineKey, replacePlan } from './plan';
import { fitOverlays, OVERLAY_BYTES, OVERLAYS, utf8Length } from './overlays';
import { buildRows, numberWidth, offsets, results, type Row, rowAt, type RowsInput } from './rows';
import { escapeGlob, folderGlob, splitGlobs } from './session.svelte';

const version = { size: 1, mtimeMs: 0, tag: 't', sha256: 'abc' };

function file(path: string, lines: number[], extra: Partial<FoundFile> = {}): FoundFile {
  return {
    path,
    version,
    lines: lines.map((line): SearchLine => ({
      line,
      preview: 'old x old',
      previewStart: 0,
      cutBefore: false,
      matches: [
        { start: 0, end: 3 },
        { start: 6, end: 9 },
      ],
    })),
    context: [],
    overlay: false,
    guarded: false,
    lossy: false,
    ...extra,
  };
}

const paths = (list: readonly FoundFile[]) => list.map((f) => f.path);

describe('the order of results', () => {
  it('puts folders before files, case aside', () => {
    const sorted = ['b.rs', 'src/b.rs', 'A.rs', 'src/a/x.rs', 'a.rs'].sort(comparePaths);
    expect(sorted).toEqual(['src/a/x.rs', 'src/b.rs', 'A.rs', 'a.rs', 'b.rs']);
    expect(comparePaths('A.rs', 'a.rs')).toBe(0);
  });

  it('merges a batch in one pass, the newer of the same file standing', () => {
    const list = [file('src/b.rs', [1]), file('z.rs', [1])];
    const batch = [file('a.rs', [1]), file('src/a/x.rs', [1]), file('SRC/B.RS', [7])];
    const merged = merge(list, batch);
    expect(paths(merged)).toEqual(['src/a/x.rs', 'SRC/B.RS', 'a.rs', 'z.rs']);
    expect(merged[1]?.lines[0]?.line).toBe(7);
    expect(merge(list, [])).toBe(list);
  });

  it('replaces the files searched again: found ones stay where they were, the others go', () => {
    const list = [file('a.rs', [1]), file('b.rs', [1]), file('c.rs', [1])];
    const next = replaceFiles(list, [file('b.rs', [2]), file('aa.rs', [1])], ['b.rs', 'c.rs', 'aa.rs']);
    expect(paths(next)).toEqual(['a.rs', 'aa.rs', 'b.rs']);
    expect(next[2]?.lines[0]?.line).toBe(2);
  });
});

describe('the plan of a replace', () => {
  it('splits editors from files and leaves out what is never replaced here', () => {
    const files = [
      file('a.rs', [1, 2, 3]),
      file('open.rs', [4]),
      file('dirty.rs', [1], { overlay: true, version: null }),
      file('closed.rs', [1], { overlay: true, version: null }),
      file('.mcp.json', [1], { guarded: true }),
      file('bad.txt', [1], { lossy: true }),
      file('gone.rs', [1]),
    ];
    const dismissed = new Set(['gone.rs', lineKey('a.rs', 2)]);
    const editors = new Set(['open.rs', 'dirty.rs']);
    const plan = replacePlan({
      files,
      dismissed,
      blocked: (f) => (f.guarded ? 'guarded' : f.lossy ? 'lossy' : null),
      inEditor: (p) => editors.has(p),
    });
    expect(plan.disk).toEqual([{ path: 'a.rs', version, lines: [1, 3] }]);
    expect(plan.editors).toEqual([
      { path: 'open.rs', version, lines: [4] },
      { path: 'dirty.rs', version: null, lines: [1] },
    ]);
    expect([plan.matches, plan.leftOut]).toEqual([8, 3]);
    const one = replacePlan({
      files,
      dismissed,
      blocked: () => null,
      inEditor: () => false,
      only: { path: 'A.RS', line: 3 },
    });
    expect(one.disk).toEqual([{ path: 'a.rs', version, lines: [3] }]);
    const dismissedLine = replacePlan({
      files,
      dismissed,
      blocked: () => null,
      inEditor: () => false,
      only: { path: 'a.rs', line: 2 },
    });
    expect(dismissedLine.disk).toEqual([]);
  });
});

describe('the history of searches', () => {
  const store = () => {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      map,
    };
  };
  const entry = (query: string, over: Partial<RecentSearch> = {}): RecentSearch => ({
    query,
    caseSensitive: false,
    wholeWord: false,
    regex: false,
    include: '',
    exclude: '',
    includeIgnored: false,
    openOnly: false,
    ...over,
  });

  it('keeps 20, newest first, without duplicates, per project', () => {
    const s = store();
    for (let i = 0; i < 25; i++) remember('p', entry(`q${i}`), s);
    remember('p', entry('q20'), s);
    remember('p', entry('q20', { regex: true }), s);
    const list = recent('p', s);
    expect(list).toHaveLength(RECENT_MAX);
    expect(list.slice(0, 3).map((e) => [e.query, e.regex])).toEqual([
      ['q20', true],
      ['q20', false],
      ['q24', false],
    ]);
    expect(recent('other', s)).toEqual([]);
    expect(forget('p', entry('q20'), s).some((e) => e.query === 'q20' && !e.regex)).toBe(false);
    clear('p', s);
    expect(s.map.size).toBe(0);
  });

  it('reads nothing it cannot use, and an empty query is no search', () => {
    const s = store();
    s.setItem('monolith.find.recent.p', '{"broken"');
    expect(recent('p', s)).toEqual([]);
    s.setItem('monolith.find.recent.p', JSON.stringify([{ query: 1 }, { query: 'x', regex: 'yes' }, null]));
    expect(recent('p', s)).toEqual([entry('x')]);
    expect(remember('p', entry(''), s)).toEqual([entry('x')]);
    expect(recent('p', null)).toEqual([]);
  });
});

describe('the rows of the results', () => {
  const base: RowsInput = {
    names: null,
    namesMore: false,
    files: [],
    collapsed: new Set(),
    dismissed: new Set(),
    context: false,
    top: [],
    end: [],
  };
  const kinds = (rows: Row[]) => rows.map((r) => r.kind);

  it('puts names first and labels the two groups only together', () => {
    const files = [file('a.rs', [1, 2])];
    const names = [{ path: 'a.rs', isDir: false, positions: [0] }];
    expect(kinds(buildRows({ ...base, files }))).toEqual(['file', 'line', 'line']);
    expect(
      kinds(buildRows({ ...base, files, names, namesMore: true, top: ['changed'], end: ['limit'] })),
    ).toEqual(['note', 'label', 'name', 'more', 'label', 'file', 'line', 'line', 'note']);
    // Names without text results: no "Text" label.
    expect(kinds(buildRows({ ...base, names }))).toEqual(['label', 'name']);
  });

  it('folds files and leaves out what was dismissed', () => {
    const files = [file('a.rs', [1, 2]), file('b.rs', [3]), file('c.rs', [4])];
    const rows = buildRows({
      ...base,
      files,
      collapsed: new Set(['a.rs']),
      dismissed: new Set(['c.rs', lineKey('b.rs', 3)]),
    });
    expect(rows.map((r) => r.key)).toEqual(['f:a.rs']);
    expect(results(files, new Set(['c.rs', lineKey('b.rs', 3)])).map((r) => r.line.line)).toEqual([1, 2]);
  });

  it('interleaves context lines with gaps between groups', () => {
    const f = file('a.rs', [3, 9], {
      context: [
        { line: 1, text: 'one' },
        { line: 2, text: 'two' },
        { line: 4, text: 'four' },
        { line: 8, text: 'eight' },
      ],
    });
    const rows = buildRows({ ...base, files: [f], context: true });
    expect(
      rows.map((r) => (r.kind === 'line' || r.kind === 'context' ? `${r.kind}${r.line.line}` : r.kind)),
    ).toEqual(['file', 'context1', 'context2', 'line3', 'context4', 'gap', 'context8', 'line9']);
    expect(kinds(buildRows({ ...base, files: [f] }))).toEqual(['file', 'line', 'line']);
  });

  it('places any row of a long list by arithmetic', () => {
    const files = Array.from({ length: 2000 }, (_, i) =>
      file(`f${String(i).padStart(4, '0')}.rs`, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
    );
    const rows = buildRows({ ...base, files });
    expect(rows).toHaveLength(22_000);
    const tops = offsets(rows);
    expect(tops[rows.length]).toBe(2000 * (28 + 10 * 24));
    expect(rowAt(tops, 0)).toBe(0);
    expect(rowAt(tops, 28)).toBe(1);
    expect(rowAt(tops, 28 + 24 * 10 - 1)).toBe(10);
    expect(rowAt(tops, 28 + 24 * 10)).toBe(11);
    expect(rowAt(tops, 1e9)).toBe(rows.length - 1);
    expect(rowAt(offsets([]), 10)).toBe(0);
  });

  it('gives the line numbers one width, wider from five digits', () => {
    expect(numberWidth(9_999)).toBe('max(34px, 4ch)');
    expect(numberWidth(19_994)).toBe('max(34px, 5ch)');
    expect(numberWidth(100_000)).toBe('max(34px, 6ch)');
  });
});

describe('the globs of a filter field', () => {
  it('splits at commas, not inside a class or braces', () => {
    expect(splitGlobs(' src/** , *.lock,,')).toEqual(['src/**', '*.lock']);
    expect(splitGlobs('*.{ts,svelte}, a[,]b/**')).toEqual(['*.{ts,svelte}', 'a[,]b/**']);
    expect(splitGlobs('[]],x, [!]],y')).toEqual(['[]]', 'x', '[!]]', 'y']);
  });

  it('puts a folder with glob characters in its name into classes', () => {
    expect(folderGlob('app/[slug]')).toBe('app/[[]slug[]]/**');
    expect(escapeGlob('a{b,c}*?')).toBe('a[{]b[,]c[}][*][?]');
    expect(folderGlob('')).toBe('');
    expect(splitGlobs(`${folderGlob('x,y')}, *.md`)).toEqual(['x[,]y/**', '*.md']);
  });
});

describe('the unsaved texts one search takes', () => {
  it('counts UTF-8 bytes as the core does', () => {
    expect(utf8Length('abc')).toBe(3);
    expect(utf8Length('é')).toBe(2);
    expect(utf8Length('中文')).toBe(6);
    expect(utf8Length('😀')).toBe(4);
    expect(utf8Length('\ud800')).toBe(3);
  });

  it('leaves out what does not fit, by bytes and by count', () => {
    const big = '中'.repeat(2_000_000); // 6 MB of UTF-8 in 2 million UTF-16 units
    const fit = fitOverlays([
      { path: 'a', text: big },
      { path: 'b', text: big },
      { path: 'c', text: 'small' },
    ]);
    expect(fit.map((o) => o.path)).toEqual(['a', 'c']);
    expect(fit.reduce((n, o) => n + utf8Length(o.text), 0)).toBeLessThanOrEqual(OVERLAY_BYTES);
    const many = Array.from({ length: OVERLAYS + 5 }, (_, i) => ({ path: `f${i}`, text: 'x' }));
    expect(fitOverlays(many)).toHaveLength(OVERLAYS);
  });
});
