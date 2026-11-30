import { describe, expect, it } from 'vitest';
import type { RootInfo, WsScope } from '$lib/ipc/bindings';
import type { WorkspaceApi } from './index';
import { pathCandidate, resolvePath, suffixMatch, touchedPaths } from './links';

describe('path candidates (W3-13 phase B)', () => {
  it('takes files with a known extension, with or without a line', () => {
    expect(pathCandidate('src/session.rs')).toEqual({ path: 'src/session.rs', line: null });
    expect(pathCandidate('crates\\pty\\src\\lib.rs:21')).toEqual({
      path: 'crates\\pty\\src\\lib.rs',
      line: 21,
    });
    expect(pathCandidate('lib.rs:21:5')).toEqual({ path: 'lib.rs', line: 21 });
    expect(pathCandidate('Cargo.toml')).toMatchObject({ path: 'Cargo.toml' });
    expect(pathCandidate('C:\\Program Files\\app\\notes.txt')).toMatchObject({ line: null });
    expect(pathCandidate('Dockerfile')).toMatchObject({ path: 'Dockerfile' });
    expect(pathCandidate('backups/site.7z')).toEqual({ path: 'backups/site.7z', line: null });
    for (const model of [
      'models/ring.glb',
      'a.STL',
      'plate.3mf',
      'part.step',
      'scene.mtl',
      'cad/bracket.FCStd',
    ])
      expect(pathCandidate(model), model).toEqual({ path: model, line: null });
    expect(pathCandidate('.gitignore')).toMatchObject({ path: '.gitignore' });
    expect(pathCandidate('"docs/brief.md"')).toMatchObject({ path: 'docs/brief.md' });
  });

  it('leaves words, dotted names, versions and URLs alone', () => {
    for (const text of [
      'sizeFor',
      'self.size',
      'v0.1.0',
      '1.2.3',
      'MAX_COLS',
      'https://example.com/a.md',
      'npm run dev',
      'foo.bar',
      '',
      '.',
      'src/',
      'notes.md and more',
    ])
      expect(pathCandidate(text), text).toBeNull();
  });

  it('matches a suffix to exactly one touched file', () => {
    const known = [
      'C:\\src\\app\\crates\\pty\\src\\session.rs',
      'C:\\src\\app\\crates\\pty\\tests\\resize.rs',
    ];
    expect(suffixMatch('src/session.rs', known)).toBe(known[0]);
    expect(suffixMatch('resize.rs', known)).toBe(known[1]);
    expect(suffixMatch('ession.rs', known)).toBeNull();
    expect(suffixMatch('lib.rs', ['a\\lib.rs', 'b\\lib.rs'])).toBeNull();
  });

  it('collects the paths tools named', () => {
    expect(
      touchedPaths([
        { file_path: 'C:\\src\\a.rs' },
        { notebook_path: 'n.ipynb' },
        { command: 'cargo test' },
        { file_path: 'C:\\src\\a.rs' },
        null,
      ]),
    ).toEqual(['C:\\src\\a.rs', 'n.ipynb']);
  });
});

describe('resolving a path through the core', () => {
  const scope: WsScope = { kind: 'chat', id: 'm1' };
  const root = { id: 'r1', kind: 'project', name: 'app', path: 'C:\\src\\app' } as RootInfo;
  const files = new Set(['crates/pty/src/session.rs', 'README.md']);
  const ok = <T>(data: T) => ({ status: 'ok' as const, data });
  const ws = {
    wsRoots: async () => ok([root]),
    fsResolve: async (_scope: WsScope, paths: string[]) =>
      ok(
        paths.map((p) => {
          const rel = p.replaceAll('\\', '/').replace(/^C:\/src\/app\/?/iu, '');
          return /^[A-Za-z]:/u.test(rel) ? null : { root: 'r1', path: rel, isDir: false };
        }),
      ),
    fsStat: async (_root: string, paths: string[]) =>
      ok(paths.map((p) => (files.has(p) ? { stat: {}, error: null } : { stat: null, error: 'notFound' }))),
  } as unknown as WorkspaceApi;

  it('opens a path the chat folder holds', async () => {
    expect(await resolvePath(ws, scope, 'README.md', [])).toMatchObject({
      target: { scope, base: 'C:\\src\\app', path: 'README.md' },
      display: 'C:\\src\\app\\README.md',
    });
  });

  it('falls back to the one touched file that ends with it', async () => {
    const touched = ['C:\\src\\app\\crates\\pty\\src\\session.rs'];
    expect(await resolvePath(ws, scope, 'src/session.rs', touched)).toMatchObject({
      target: { path: 'crates/pty/src/session.rs' },
    });
    expect(await resolvePath(ws, scope, 'src/session.rs', [])).toBeNull();
  });

  it('never opens a path outside the roots', async () => {
    expect(await resolvePath(ws, scope, 'D:\\other\\x.rs', [])).toBeNull();
  });
});
