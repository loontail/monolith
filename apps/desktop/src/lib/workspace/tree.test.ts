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
  movedPath,
  nameProblem,
  planMove,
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

describe('the Files tree', () => {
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

  /** Folders by path, each with its entries (a name ending in `/` is a folder). */
  const disk = (tree: Record<string, string[]>) => {
    const read: string[] = [];
    const list = (path: string) => {
      read.push(path);
      const names = tree[path];
      return Promise.resolve(
        names ? names.map((n) => ({ name: n.replace(/\/$/u, ''), isDir: n.endsWith('/') })) : null,
      );
    };
    const isDir = (path: string) => {
      const at = path.lastIndexOf('/');
      const name = path.slice(at + 1);
      return (tree[at < 0 ? '' : path.slice(0, at)] ?? []).includes(`${name}/`);
    };
    return { list, isDir, read };
  };

  it('plans a drop as Explorer moves: free names move, files of the same name are replaced', async () => {
    const d = disk({ src: ['a.rs', 'b.rs'], docs: ['A.RS', 'c.md'] });
    const plan = await planMove(['src/a.rs', 'src/b.rs'], 'docs', d.isDir, d.list);
    expect(plan.steps).toEqual([
      { from: 'src/a.rs', to: 'docs/A.RS', replace: true },
      { from: 'src/b.rs', to: 'docs/b.rs', replace: false },
    ]);
    expect(plan.replaced).toEqual(['docs/A.RS']);
    expect(plan.tops).toEqual(['docs/A.RS', 'docs/b.rs']);
    expect(plan.kept).toEqual([]);
    // A folder it cannot read takes everything as new; the core refuses a taken name.
    const blind = await planMove(['src/a.rs'], 'gone', d.isDir, d.list);
    expect(blind.steps).toEqual([{ from: 'src/a.rs', to: 'gone/a.rs', replace: false }]);
  });

  it('merges a folder into the one of its name, folder by folder, and never replaces a folder', async () => {
    const d = disk({
      '': ['in/', 'out/'],
      in: ['lib/'],
      'in/lib': ['x.rs', 'new.rs', 'deep/', 'clash'],
      'in/lib/deep': ['d.rs'],
      out: ['LIB/'],
      'out/LIB': ['x.rs', 'own.rs', 'deep/', 'clash/'],
      'out/LIB/deep': ['d.rs'],
    });
    const plan = await planMove(['in/lib'], 'out', d.isDir, d.list);
    expect(plan.steps).toEqual([
      { from: 'in/lib/x.rs', to: 'out/LIB/x.rs', replace: true },
      { from: 'in/lib/new.rs', to: 'out/LIB/new.rs', replace: false },
      { from: 'in/lib/deep/d.rs', to: 'out/LIB/deep/d.rs', replace: true },
    ]);
    expect(plan.replaced).toEqual(['out/LIB/x.rs', 'out/LIB/deep/d.rs']);
    // A file where a folder of its name is stays where it is.
    expect(plan.kept).toEqual(['in/lib/clash']);
    expect(plan.merged).toEqual(['in/lib', 'in/lib/deep']);
    expect(plan.tops).toEqual(['out/LIB']);
  });

  it('keeps what must not be replaced where it is', async () => {
    const d = disk({
      '': ['a/', 'x/', 'docs/'],
      a: ['a/'],
      'a/a': ['f'],
      x: ['.mcp.json', 'n.md'],
      docs: ['n.md'],
    });
    // What is there holds what moves: a folder `a` at the top, `a/a` moving up.
    expect((await planMove(['a/a'], '', d.isDir, d.list)).kept).toEqual(['a/a']);
    // What agents read as they start does not move from here, and a file with unsaved edits there
    // is not replaced.
    const held = (p: string) => p === 'docs/n.md';
    const plan = await planMove(['x/.mcp.json', 'x/n.md'], 'docs', d.isDir, d.list, held);
    expect(plan.kept).toEqual(['x/.mcp.json', 'x/n.md']);
    expect(plan.steps).toEqual([]);
    // A link of that name is neither merged into nor replaced.
    const linked = (path: string) =>
      Promise.resolve(path === 'docs' ? [{ name: 'n.md', isDir: false, link: true }] : []);
    expect((await planMove(['x/n.md'], 'docs', () => false, linked)).kept).toEqual(['x/n.md']);
  });

  it('selects a range in screen order', () => {
    const rows = flatten(folders, new Set(['src']));
    expect(rangeBetween(rows, 'README.md', 'src/lib.rs')).toEqual(['src/lib.rs', 'src/main.rs', 'README.md']);
  });
});

describe('the editor’s guesses', () => {
  it('finds the language from the name, then the shebang', () => {
    expect(languageFor('src/main.rs')?.name).toBe('Rust');
    expect(languageFor('App.svelte')?.name).toBe('HTML');
    expect(languageFor('Dockerfile')?.name).toBe('Dockerfile');
    expect(languageFor('CMakeLists.txt')?.name).toBe('CMake');
    expect(languageFor('build.PS1')?.name).toBe('PowerShell');
    expect(languageFor('stubs/os.pyi')?.name).toBe('Python');
    expect(languageFor('.config/env.zsh')?.name).toBe('Shell');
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

  it('picks the size band', () => {
    expect(bandFor(5 * 1024 * 1024, 200)).toBe('full');
    expect(bandFor(5 * 1024 * 1024 + 1, 200)).toBe('plain');
    expect(bandFor(1000, 128 * 1024 + 1)).toBe('plain');
    expect(longestLine('ab\nabcd\r\nx')).toBe(5);
  });
});
