import { describe, expect, it } from 'vitest';
import type { FsEntry } from '$lib/ipc/bindings';
import { detectIndent } from './indent';
import { languageFor, shebangOf } from './editor/languages';
import {
  canMoveInto,
  duplicateName,
  flatten,
  type Folder,
  movedPath,
  nameProblem,
  rangeBetween,
  sortEntries,
  topmost,
} from './tree';
import { bandFor, longestLine } from './editor/setup';

const entry = (name: string, isDir = false): FsEntry =>
  ({ name, isDir, size: 1, mtimeMs: 0, kind: 'code', link: null, ignored: false, hidden: false }) as FsEntry;
const folder = (...entries: FsEntry[]): Folder => ({
  status: 'ok',
  entries: sortEntries(entries),
  truncated: false,
});

describe('the Files tree (W3-14)', () => {
  const folders = new Map<string, Folder>([
    ['', folder(entry('src', true), entry('README.md'), entry('.main.rs.1a2b3c4d.monolith-tmp'))],
    ['src', folder(entry('main.rs'), entry('lib.rs'))],
  ]);

  it('lists open folders in order and never the save path’s temp files', () => {
    const rows = flatten(folders, new Set(['src']));
    expect(rows.map((r) => r.path)).toEqual(['src', 'src/lib.rs', 'src/main.rs', 'README.md']);
    expect(flatten(folders, new Set()).map((r) => r.path)).toEqual(['src', 'README.md']);
  });

  it('puts the name box where the new entry or the renamed one goes', () => {
    const fresh = flatten(folders, new Set(['src']), { mode: 'newFile', parent: 'src' });
    expect(fresh.map((r) => `${r.kind}:${r.path}`)).toEqual([
      'entry:src',
      'edit:src/',
      'entry:src/lib.rs',
      'entry:src/main.rs',
      'entry:README.md',
    ]);
    const rename = flatten(folders, new Set(['src']), { mode: 'rename', path: 'src/main.rs' });
    expect(rename.find((r) => r.path === 'src/main.rs')?.kind).toBe('edit');
  });

  it('shows loading for a folder still being read', () => {
    const rows = flatten(new Map([['', folder(entry('a', true))]]), new Set(['a']));
    expect(rows.at(-1)).toMatchObject({ kind: 'note', note: 'loading', depth: 1 });
  });

  it('refuses names Windows refuses', () => {
    for (const bad of [
      'a/b',
      'a\\b',
      'x:y',
      'what?',
      'star*',
      'q"',
      '<a>',
      'p|q',
      'dot.',
      'space ',
      '.',
      '..',
      'tab\t',
    ])
      expect(nameProblem(bad), bad).toBe('invalid');
    expect(nameProblem('  ')).toBe('empty');
    for (const ok of ['main.rs', '.gitignore', 'файл.txt', 'a b.md']) expect(nameProblem(ok), ok).toBeNull();
  });

  it('names a duplicate after the first free "copy"', () => {
    expect(duplicateName('main.rs', new Set(['main.rs']))).toBe('main copy.rs');
    expect(duplicateName('main.rs', new Set(['main.rs', 'Main Copy.rs']))).toBe('main copy 2.rs');
    expect(duplicateName('Makefile', new Set())).toBe('Makefile copy');
    expect(duplicateName('.gitignore', new Set())).toBe('.gitignore copy');
  });

  it('moves tabs with a rename or a folder move, and refuses moves into themselves', () => {
    expect(movedPath('src/main.rs', 'src/main.rs', 'src/app.rs')).toBe('src/app.rs');
    expect(movedPath('src/a/b.rs', 'src', 'lib')).toBe('lib/a/b.rs');
    expect(movedPath('srcx/b.rs', 'src', 'lib')).toBeNull();
    expect(canMoveInto(['src'], 'src/a')).toBe(false);
    expect(canMoveInto(['src'], 'src')).toBe(false);
    expect(canMoveInto(['src/a.rs'], 'src')).toBe(false);
    expect(canMoveInto(['src/a.rs'], 'docs')).toBe(true);
    expect(canMoveInto(['docs/a.md'], '')).toBe(true);
    expect(topmost(['src', 'src/a.rs', 'docs/x'])).toEqual(['src', 'docs/x']);
  });

  it('selects a range in screen order', () => {
    const rows = flatten(folders, new Set(['src']));
    expect(rangeBetween(rows, 'README.md', 'src/lib.rs')).toEqual(['src/lib.rs', 'src/main.rs', 'README.md']);
  });
});

describe('the editor’s guesses (W3-14)', () => {
  it('finds the language from the name, then the shebang', () => {
    expect(languageFor('src/main.rs')?.name).toBe('Rust');
    expect(languageFor('App.svelte')?.name).toBe('HTML');
    expect(languageFor('Dockerfile')?.name).toBe('Dockerfile');
    expect(languageFor('CMakeLists.txt')?.name).toBe('CMake');
    expect(languageFor('build.PS1')?.name).toBe('PowerShell');
    expect(languageFor('tool', '#!/usr/bin/env python3')?.name).toBe('Python');
    expect(languageFor('run', '#!/bin/bash -e')?.name).toBe('Shell');
    expect(languageFor('notes')).toBeNull();
    expect(shebangOf('#!/usr/bin/env -S node --no-warnings')).toBe('node');
  });

  it('finds the indentation a file uses', () => {
    expect(detectIndent('fn a() {\n    b();\n    if x {\n        c();\n    }\n}\n')).toEqual({
      tabs: false,
      size: 4,
    });
    expect(detectIndent('a:\n  b:\n    c: 1\n  d: 2\n')).toEqual({ tabs: false, size: 2 });
    expect(detectIndent('x {\n\ty;\n\tz;\n}\n')).toEqual({ tabs: true, size: 4 });
    expect(detectIndent('no indent\nat all\n')).toEqual({ tabs: false, size: 4 });
  });

  it('picks the size band (spike-ide recs 16-17)', () => {
    expect(bandFor(5 * 1024 * 1024, 200)).toBe('full');
    expect(bandFor(5 * 1024 * 1024 + 1, 200)).toBe('plain');
    expect(bandFor(1000, 128 * 1024 + 1)).toBe('plain');
    expect(longestLine('ab\nabcd\r\nx')).toBe(5);
  });
});
