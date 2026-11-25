// The rows that find a file (docs/design/redesign/shell.md 2.4): what is listed while nothing is
// typed, and which part of a name matches.

import { describe, expect, it } from 'vitest';
import { targetId, type TabKind, type TabRef } from '$lib/layout/strip';
import { EMPTY_ROWS, emptyRows, fileRow, foundRows, ranges } from './files';

const BASE = 'C:\\src\\atlas';
const tab = (path: string, projectId = 'p1', kind: TabKind = 'file'): TabRef => {
  const target = { scope: { kind: 'project', id: projectId } as const, base: BASE, path };
  return { id: targetId(kind, target), kind, title: path, projectId, target };
};
const paths = (rows: { path: string }[]) => rows.map((r) => r.path);

describe('a file as a row', () => {
  it('is its name and its folder, with the parts of the name that match', () => {
    const row = fileRow(BASE, 'crates/pty/src/lib.rs', [0, 1, 15, 16, 19]);
    expect(row).toMatchObject({ name: 'lib.rs', folder: 'crates/pty/src' });
    expect(row.match).toEqual([
      [0, 2],
      [4, 5],
    ]);
    expect(fileRow(BASE, 'README.md', [0, 1, 2])).toMatchObject({ folder: '', match: [[0, 3]] });
  });

  it('has neighbouring positions as ranges', () => {
    expect(ranges([])).toEqual([]);
    expect(ranges([2, 3, 4, 9], 2)).toEqual([
      [0, 3],
      [7, 8],
    ]);
  });

  it('is never a folder of the index', () => {
    const items = [
      { path: 'src', isDir: true, positions: [] },
      { path: 'src/a.rs', isDir: false, positions: [4] },
    ];
    expect(paths(foundRows(BASE, items))).toEqual(['src/a.rs']);
  });
});

describe('while nothing is typed', () => {
  const top = { base: BASE, names: ['Cargo.toml', 'README.md'] };

  it('lists the project’s open files by recency, then earlier picks, each once', () => {
    const rows = emptyRows({
      projectId: 'p1',
      open: [
        tab('b.rs'),
        tab('other.rs', 'p2'),
        tab('doc.pdf', 'p1', 'preview'),
        tab('r.html', 'p1', 'browser'),
      ],
      picked: [
        { base: BASE, path: 'old.rs' },
        { base: BASE.toLowerCase(), path: 'B.RS' },
      ],
      top,
    });
    expect(paths(rows)).toEqual(['b.rs', 'doc.pdf', 'r.html', 'old.rs']);
  });

  it('lists eight at most', () => {
    const picked = Array.from({ length: 20 }, (_, i) => ({ base: BASE, path: `f${i}.rs` }));
    expect(emptyRows({ projectId: 'p1', open: [], picked, top })).toHaveLength(EMPTY_ROWS);
  });

  it('lists the folder’s own files when there are none of these', () => {
    const none = { projectId: 'p1', open: [], picked: [] };
    expect(paths(emptyRows({ ...none, top }))).toEqual(['Cargo.toml', 'README.md']);
    expect(emptyRows({ ...none, top: null })).toEqual([]);
  });
});
