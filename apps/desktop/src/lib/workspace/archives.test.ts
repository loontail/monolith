import { describe, expect, it } from 'vitest';
import type { ArchiveEntry } from '$lib/ipc/bindings';
import {
  afterEdits,
  archiveCounts,
  archiveStem,
  canMoveWithin,
  commonFolder,
  dragPick,
  formatLabel,
  lookFirst,
  namesWords,
  newest,
  readmeOf,
  topmostIn,
  writable,
} from './archives';
import { archiveTree } from './previewData';

const entry = (index: number, path: string, extra: Partial<ArchiveEntry> = {}): ArchiveEntry =>
  ({
    index,
    path,
    isDir: path.endsWith('/'),
    size: 100,
    packed: 50,
    mtimeMs: 1_700_000_000_000 + index,
    unsafePath: false,
    encrypted: false,
    link: null,
    previewable: !path.endsWith('/'),
    ...extra,
  }) as ArchiveEntry;

describe('archives', () => {
  it('names a new archive as the core does', () => {
    const dirs = new Set(['crates/runtime', 'src']);
    const isDir = (p: string) => dirs.has(p);
    expect(archiveStem(['crates/runtime'], isDir, 'atlas')).toBe('runtime');
    expect(archiveStem(['src/main.rs'], isDir, 'atlas')).toBe('main');
    expect(archiveStem(['.env'], isDir, 'atlas')).toBe('.env');
    expect(archiveStem(['src/a.rs', 'src/b.rs'], isDir, 'atlas')).toBe('src');
    expect(archiveStem(['a.rs', 'b.rs'], isDir, 'atlas')).toBe('atlas');
  });

  it('counts files and the folders their paths imply', () => {
    const entries = [
      entry(0, 'src/'),
      entry(1, 'src/lib/a.rs'),
      entry(2, 'README.md'),
      entry(3, 'docs/x/y.md'),
    ];
    expect(archiveCounts(entries)).toEqual({ files: 3, folders: 4 });
  });

  it('puts what to look at first in order', () => {
    const entries = [
      entry(0, 'latest', { link: 'src/main.rs', previewable: false }),
      entry(1, 'secret/keys.txt', { encrypted: true, previewable: false }),
      entry(2, 'data/zeros.bin', { size: 4_000_000_000, packed: 4_000_000 }),
      entry(3, '../../evil.dll', { unsafePath: true }),
      entry(4, 'ok.txt'),
    ];
    expect(lookFirst(entries).map((w) => w.kind)).toEqual(['unsafe', 'large', 'encrypted', 'link']);
  });

  it('finds the README at the top or in the one top folder', () => {
    expect(readmeOf([entry(0, 'src/a.rs'), entry(1, 'README.md')])?.index).toBe(1);
    expect(readmeOf([entry(0, 'pkg/README'), entry(1, 'pkg/a.rs')])?.index).toBe(0);
    expect(readmeOf([entry(0, 'a/README.md'), entry(1, 'b/c.rs')])).toBeNull();
    expect(readmeOf([entry(0, 'README.md', { unsafePath: true })])).toBeNull();
  });

  it('turns dragged rows into entries and the folder part left off', () => {
    const entries = [
      entry(0, 'src/'),
      entry(1, 'src/lib/'),
      entry(2, 'src/lib/x.rs'),
      entry(3, 'src/main.rs'),
      entry(4, 'README.md'),
    ];
    const tree = archiveTree(entries);
    const src = tree.children.find((n) => n.name === 'src');
    const lib = src?.children.find((n) => n.name === 'lib');
    const main = src?.children.find((n) => n.name === 'main.rs');
    if (!src || !lib || !main) throw new Error('no tree');
    expect(dragPick([lib, main], entries)).toEqual({
      entries: [1, 2, 3],
      strip: 'src',
      names: ['lib', 'main.rs'],
    });
    expect(dragPick([src], entries).strip).toBe('');
    expect(commonFolder(['a/b/c', 'a/b/d/e', 'a/x'])).toBe('a');
  });

  it('words names, formats and what takes files', () => {
    const more = (n: number) => `${n} more`;
    expect(namesWords(['src'], 'and', more)).toBe('src');
    expect(namesWords(['src', 'README.md'], 'and', more)).toBe('src and README.md');
    expect(namesWords(['a', 'b', 'c', 'd'], 'and', more)).toBe('a, b and 2 more');
    expect([formatLabel('tarGz'), formatLabel('sevenZ')]).toEqual(['TAR.GZ', '7Z']);
    expect([writable('inPlace'), writable('rewrite'), writable('signed'), writable('single')]).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(newest([entry(0, 'a'), entry(5, 'b')])).toBe(1_700_000_000_005);
  });

  it('tells where entries may move inside their archive, and where a path is after changes', () => {
    expect(canMoveWithin(['src/a.rs'], 'docs')).toBe(true);
    expect(canMoveWithin(['src'], 'src')).toBe(false);
    expect(canMoveWithin(['src'], 'src/lib')).toBe(false);
    expect(canMoveWithin(['src/a.rs'], 'src')).toBe(false);
    // Names compare exactly, as archives store them.
    expect(canMoveWithin(['src/a.rs'], 'SRC')).toBe(true);
    expect(canMoveWithin([], 'docs')).toBe(false);
    expect(topmostIn(['a/b', 'a', 'c', 'a/b/c', 'c'])).toEqual(['a', 'c']);
    const edits = [
      { kind: 'rename' as const, path: 'src', name: 'lib' },
      { kind: 'move' as const, paths: ['lib/x'], into: 'docs' },
      { kind: 'delete' as const, paths: ['old'] },
    ];
    expect(afterEdits('src/x/y.rs', edits)).toBe('docs/x/y.rs');
    expect(afterEdits('src/a.rs', edits)).toBe('lib/a.rs');
    expect(afterEdits('old/keep.txt', edits)).toBeNull();
    expect(afterEdits('other', edits)).toBe('other');
  });
});
