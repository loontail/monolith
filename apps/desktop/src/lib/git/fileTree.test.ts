// The changed files as a tree of their folders.

import { describe, expect, it } from 'vitest';
import { entryKey } from './changes';
import { change } from './fake';
import { treeLines } from './fileTree';

const FILES = [
  change('crates/runtime/src/session.rs', { letter: 'M', added: 42, removed: 7 }),
  change('crates/runtime/src/lifecycle.rs', { letter: 'M', added: 6, removed: 2 }),
  change('crates/runtime/tests/resize.rs', { letter: 'A', added: 31, removed: 0 }),
  change('crates/pty/src/lib.rs', { letter: 'M', added: 10, removed: 1 }),
  change('crates/pty/Cargo.toml', { letter: 'M', added: 1, removed: 0 }),
  change('docs/adr/0030-resize.md', { letter: 'A', added: 24, removed: 0 }),
];

const drawn = (closed: string[] = []) =>
  treeLines(FILES, new Set(closed), entryKey).map(
    (l) => `${'  '.repeat(l.depth)}${l.name}${l.open ? '/' : ''}`,
  );

describe('the tree of changed files', () => {
  it('has folders first, then files, by name, and joins a folder with its only child folder', () => {
    expect(drawn()).toEqual([
      'crates/',
      '  pty/',
      '    src/',
      '      lib.rs',
      '    Cargo.toml',
      '  runtime/',
      '    src/',
      '      lifecycle.rs',
      '      session.rs',
      '    tests/',
      '      resize.rs',
      'docs/adr/',
      '  0030-resize.md',
    ]);
  });

  it('shows a closed folder without what is in it', () => {
    expect(drawn(['crates/runtime', 'docs/adr'])).toEqual([
      'crates/',
      '  pty/',
      '    src/',
      '      lib.rs',
      '    Cargo.toml',
      '  runtime',
      'docs/adr',
    ]);
  });

  it('names a file’s row by its entry, a folder’s by its path', () => {
    const lines = treeLines(FILES, new Set(), entryKey);
    expect(new Set(lines.map((l) => l.key)).size).toBe(lines.length);
    expect(lines.find((l) => l.name === 'docs/adr')?.path).toBe('docs/adr');
    expect(lines.find((l) => l.name === 'lib.rs')?.entry).toBe(FILES[3]);
  });

  it('keeps files at the top beside the folders', () => {
    const lines = treeLines(
      [
        change('README.md', { letter: 'M', added: 1, removed: 1 }),
        change('src/a.rs', { letter: 'A', added: 1, removed: 0 }),
      ],
      new Set(),
      entryKey,
    );
    expect(lines.map((l) => [l.depth, l.name])).toEqual([
      [0, 'src'],
      [1, 'a.rs'],
      [0, 'README.md'],
    ]);
  });
});
