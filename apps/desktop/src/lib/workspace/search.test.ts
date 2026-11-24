import { describe, expect, it } from 'vitest';
import type { SearchLine } from '$lib/ipc/bindings';
import {
  comparePaths,
  lineKey,
  lineParts,
  mergeFiles,
  replacePlan,
  replacer,
  type SearchFile,
  splitGlobs,
} from './search';

const version = { size: 1, mtimeMs: 0, tag: 't', sha256: 'abc' };

function file(path: string, lines: number[], extra: Partial<SearchFile> = {}): SearchFile {
  return {
    path,
    version,
    lines: lines.map((line): SearchLine => ({
      line,
      preview: 'old x old',
      previewStart: 0,
      cutBefore: false,
      matches: [{ start: 0, end: 3 }],
    })),
    viewOnly: false,
    lossy: false,
    ...extra,
  };
}

describe('find in files (W4-05)', () => {
  it('splits globs and keeps results in folder order', () => {
    expect(splitGlobs(' *.rs, ,src/** ')).toEqual(['*.rs', 'src/**']);
    const merged = mergeFiles([file('src/b.rs', [1])], [file('README.md', [1]), file('src/a/x.rs', [1])]);
    expect(merged.map((f) => f.path)).toEqual(['src/a/x.rs', 'src/b.rs', 'README.md']);
    expect(comparePaths('A.rs', 'a.rs')).toBe(0);
  });

  it('cuts a line into text, matches and the replacement preview', () => {
    const matches = [
      { start: 4, end: 7 },
      { start: 10, end: 13 },
    ];
    // The preview starts at column 2 of the line.
    expect(lineParts('x old y old z', 2, matches)).toEqual([
      { text: 'x ', kind: 'text' },
      { text: 'old', kind: 'match' },
      { text: ' y ', kind: 'text' },
      { text: 'old', kind: 'match' },
      { text: ' z', kind: 'text' },
    ]);
    expect(lineParts('x old', 2, matches, () => 'new').map((p) => p.kind)).toEqual([
      'text',
      'match',
      'insert',
    ]);
    // A match past the preview's end is not drawn.
    expect(lineParts('ab', 0, [{ start: 10, end: 12 }])).toEqual([{ text: 'ab', kind: 'text' }]);
  });

  it('previews regex replacements with groups', () => {
    const opts = {
      pattern: '(\\w)=(?<v>\\d+)',
      regex: true,
      caseSensitive: false,
      wholeWord: false,
      include: [],
      exclude: [],
      includeIgnored: false,
    };
    // The same cases as search.rs: what the preview shows is what is written.
    const rust = { ...opts, pattern: '(\\w)=(?P<v>\\d+)(z)?' };
    for (const [replacement, want] of [
      ['$1_suffix', 'a_suffix'],
      ['$1abc', 'aabc'],
      ['${1}0', 'a0'],
      ['${v}:$1 $$', '12:a $'],
      ['$0!', 'a=12!'],
      ['$price', '$price'],
      ['${nope}', '${nope}'],
      ['$9', '$9'],
      ['[$3]', '[]'],
      ['100$', '100$'],
      ['${', '${'],
    ] as const)
      expect(replacer(rust, replacement)('a=12'), replacement).toBe(want);
    expect(replacer({ ...opts, regex: false }, '$1')('a=12')).toBe('$1');
    // A pattern the browser cannot read, or a match it does not see: as typed.
    expect(replacer({ ...opts, pattern: '(?i)x' }, '$0!')('x')).toBe('$0!');
    expect(replacer({ ...opts, pattern: '\\w+' }, '<$0>')('слово')).toBe('<$0>');
  });

  it('plans a replace without dismissed, unsaved, view-only or lossy files', () => {
    const files = [
      file('a.rs', [1, 2, 3]),
      file('b.rs', [1]),
      file('dirty.rs', [1]),
      file('.mcp.json', [1], { viewOnly: true }),
      file('bad.txt', [1], { lossy: true }),
      file('gone.rs', [1]),
    ];
    const dismissed = new Set(['gone.rs', lineKey('a.rs', 2)]);
    const plan = replacePlan(files, dismissed, (p) => p === 'dirty.rs');
    expect(plan.files).toEqual([
      { path: 'a.rs', version, lines: [1, 3] },
      { path: 'b.rs', version, lines: [1] },
    ]);
    expect([plan.matches, plan.unsaved, plan.viewOnly, plan.lossy]).toEqual([3, 1, 1, 1]);
    expect(replacePlan(files, dismissed, () => false, { path: 'a.rs', line: 3 }).files).toEqual([
      { path: 'a.rs', version, lines: [3] },
    ]);
    expect(replacePlan(files, dismissed, () => false, { path: 'a.rs', line: 2 }).files).toEqual([]);
  });
});
