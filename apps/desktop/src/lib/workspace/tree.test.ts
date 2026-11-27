import { describe, expect, it } from 'vitest';
import type { FsEntry } from '$lib/ipc/bindings';
import { detectIndent } from './indent';
import { languageFor, shebangOf } from './editor/languages';
import {
  ancestorsOf,
  canMoveInto,
  duplicateName,
  flatten,
  type Folder,
  isViewOnly,
  mergeGhosts,
  movedPath,
  nameProblem,
  rangeBetween,
  siblingsOf,
  sortEntries,
  topmost,
  typeAhead,
} from './tree';
import { bandFor, longestLine } from './editor/setup';

const entry = (name: string, isDir = false): FsEntry =>
  ({ name, isDir, size: 1, mtimeMs: 0, kind: 'code', link: null, ignored: false, hidden: false }) as FsEntry;
const folder = (...entries: FsEntry[]): Folder => ({
  status: 'ok',
  entries: sortEntries(entries),
  truncated: false,
});

describe('the Files tree (files-editor.md 2.1)', () => {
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

  it('shows loading for a folder still being read, and the top folder’s states not as rows', () => {
    const rows = flatten(new Map([['', folder(entry('a', true))]]), new Set(['a']));
    expect(rows.at(-1)).toMatchObject({ kind: 'note', note: 'loading', depth: 1, folder: 'a' });
    expect(flatten(new Map(), new Set())).toEqual([]);
    const failed = new Map<string, Folder>([
      ['', folder(entry('a', true))],
      ['a', { status: 'failed', entries: [], truncated: false }],
    ]);
    expect(flatten(failed, new Set(['a'])).at(-1)).toMatchObject({
      kind: 'note',
      note: 'failed',
      folder: 'a',
    });
  });

  it('sorts folders first, case aside, numbers by value, without .git', () => {
    const sorted = sortEntries([
      entry('a10.rs'),
      entry('B.rs'),
      entry('a2.rs'),
      entry('.git', true),
      entry('z', true),
      entry('A1.rs'),
    ]);
    expect(sorted.map((e) => e.name)).toEqual(['z', 'A1.rs', 'a2.rs', 'a10.rs', 'B.rs']);
  });

  it('shows the deleted files git tracks in their sorted place, once', () => {
    const entries = sortEntries([entry('a.rs'), entry('c.rs'), entry('src', true)]);
    const merged = mergeGhosts(entries, ['b.rs', 'C.RS']);
    expect(merged.map((e) => `${e.name}${e.ghost ? '*' : ''}`)).toEqual(['src', 'a.rs', 'b.rs*', 'c.rs']);
    expect(mergeGhosts(entries, [])).toBe(entries);
    const rows = flatten(folders, new Set(['src']), null, (f) => (f === 'src' ? ['gone.rs'] : []));
    expect(rows.map((r) => r.path)).toEqual(['src', 'src/gone.rs', 'src/lib.rs', 'src/main.rs', 'README.md']);
  });

  it('walks by typing, and picks siblings and ancestors', () => {
    const rows = flatten(
      new Map([['', folder(entry('alpha'), entry('apple'), entry('beta'), entry('Bravo'))]]),
      new Set(),
    );
    expect(typeAhead(rows, null, 'b')).toBe('beta');
    expect(typeAhead(rows, 'beta', 'b')).toBe('Bravo');
    expect(typeAhead(rows, 'Bravo', 'b')).toBe('beta');
    expect(typeAhead(rows, 'alpha', 'ap')).toBe('apple');
    expect(typeAhead(rows, 'alpha', 'aa')).toBe('apple');
    expect(typeAhead(rows, 'alpha', 'x')).toBeNull();
    const all = flatten(folders, new Set(['src']));
    expect(siblingsOf(all, 'src/main.rs')).toEqual(['src/lib.rs', 'src/main.rs']);
    expect(siblingsOf(all, 'src')).toEqual(['src', 'README.md']);
    expect(ancestorsOf('a/b/c.rs')).toEqual(['a', 'a/b']);
    expect(ancestorsOf('top.rs')).toEqual([]);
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

  it('knows what agents read as they start and managed settings, as the core does', () => {
    for (const fixed of [
      '.mcp.json',
      'sub/.MCP.JSON',
      '.claude/settings.json',
      'pkg/.Claude/Settings.Local.json',
      'managed-settings.json',
      'x/managed-mcp.json',
      'managed-settings.d',
      'managed-settings.d/10-x.json',
    ])
      expect(isViewOnly(fixed), fixed).toBe(true);
    for (const free of [
      'mcp.json',
      'settings.json',
      '.claude',
      '.claude/commands/x.md',
      '.claude/agents/settings.json',
      '.mcp.json.bak',
    ])
      expect(isViewOnly(free), free).toBe(false);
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
