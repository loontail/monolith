import { describe, expect, it } from 'vitest';
import type { RootInfo, WsScope } from '$lib/ipc/bindings';
import type { WorkspaceApi } from './index';
import {
  createResolver,
  isUnc,
  joinInRoot,
  MAX_LINKS,
  MISS_TTL_MS,
  parentOf,
  pathCandidate,
  textLinks,
} from './links';

describe('W3-06b: shares, batches and output links', () => {
  it('never takes a UNC, device or extended path', () => {
    for (const p of [
      '\\\\server\\share\\a.md',
      '//server/share/a.md',
      '\\\\?\\C:\\a.md',
      '\\\\.\\pipe\\x.log',
      '\\??\\C:\\a.md',
    ])
      expect(pathCandidate(p), p).toBeNull();
    expect(isUnc('\\\\srv\\x')).toBe(true);
    expect(isUnc('C:\\x')).toBe(false);
  });

  const scope: WsScope = { kind: 'chat', id: 'm1' };
  const roots = [
    { id: 'r1', kind: 'project', name: 'app', path: 'C:\\src\\app' },
    { id: 'r2', kind: 'addedDir', name: 'lib', path: 'D:\\lib' },
  ] as RootInfo[];
  const files = new Set(['r1:README.md', 'r1:src/main.rs', 'r2:x.ts']);
  const ok = <T>(data: T) => ({ status: 'ok' as const, data });
  function fakeWs() {
    const calls = { resolve: 0, resolved: [] as string[][], stat: [] as string[] };
    const ws = {
      wsRoots: async () => ok(roots),
      fsResolve: async (_scope: WsScope, paths: string[]) => {
        calls.resolve++;
        calls.resolved.push(paths);
        return ok(
          paths.map((p) => {
            const n = p.replaceAll('\\', '/');
            if (/^C:\/src\/app\//iu.test(n)) return { root: 'r1', path: n.slice(11), isDir: false };
            if (/^D:\/lib\//iu.test(n)) return { root: 'r2', path: n.slice(7), isDir: false };
            if (/^[A-Za-z]:/u.test(n) || n.startsWith('//')) return null;
            return { root: 'r1', path: n, isDir: false };
          }),
        );
      },
      fsStat: async (root: string, paths: string[]) => {
        calls.stat.push(root);
        return ok(
          paths.map((p) =>
            files.has(`${root}:${p}`)
              ? { stat: { kind: 'code', size: 1, mime: 'text/plain' }, error: null }
              : { stat: null, error: 'notFound' },
          ),
        );
      },
    } as unknown as WorkspaceApi;
    return { ws, calls };
  }

  it('resolves the paths of one tick in one fs_resolve and one fs_stat per root', async () => {
    const { ws, calls } = fakeWs();
    const r = createResolver(ws, scope, () => []);
    const [a, b, c, d] = await Promise.all([
      r.resolve('README.md'),
      r.resolve('C:\\src\\app\\src\\main.rs'),
      r.resolve('D:\\lib\\x.ts'),
      r.resolve('E:\\elsewhere\\y.ts'),
    ]);
    expect(calls.resolve).toBe(1);
    expect(calls.stat.sort()).toEqual(['r1', 'r2']);
    expect(a?.display).toBe('C:\\src\\app\\README.md');
    expect(b?.target.path).toBe('src/main.rs');
    expect(c?.root.id).toBe('r2');
    expect(d).toBeNull();
    // Known answers come back without asking.
    expect(r.peek('README.md')?.target.path).toBe('README.md');
    await r.resolve('README.md');
    expect(calls.resolve).toBe(1);
  });

  it('asks again for a missing path after its time, and never for a share', async () => {
    let now = 0;
    const { ws, calls } = fakeWs();
    const r = createResolver(
      ws,
      scope,
      () => [],
      () => now,
    );
    expect(await r.resolve('later.md')).toBeNull();
    expect(r.peek('later.md')).toBeNull();
    now += MISS_TTL_MS + 1;
    expect(r.peek('later.md')).toBeUndefined();
    expect(await r.resolve('\\\\server\\share\\a.md')).toBeNull();
    expect(calls.resolved.flat()).not.toContain('\\\\server\\share\\a.md');
  });

  it('finds a relative path through the one touched file that ends with it', async () => {
    const { ws } = fakeWs();
    const r = createResolver(ws, scope, () => ['C:\\src\\app\\src\\main.rs']);
    expect((await r.resolve('main.rs'))?.target.path).toBe('src/main.rs');
  });

  it('splits output into text, addresses and path candidates without changing it', () => {
    const source =
      'see src/main.rs:12: fn main\nopen https://example.com/pr/1. or README.md, not v1.2.3\n\\\\srv\\s\\a.md';
    const parts = textLinks(source);
    expect(parts.filter((p) => p.t !== 'text')).toEqual([
      { t: 'path', text: 'src/main.rs:12', path: 'src/main.rs', line: 12 },
      { t: 'url', text: 'https://example.com/pr/1', href: 'https://example.com/pr/1' },
      { t: 'path', text: 'README.md', path: 'README.md', line: null },
    ]);
    expect(parts.map((p) => p.text).join('')).toBe(source);
    const many = Array.from({ length: MAX_LINKS + 20 }, (_, i) => `f${i}.rs`).join(' ');
    expect(textLinks(many).filter((p) => p.t === 'path')).toHaveLength(MAX_LINKS);
  });

  it('joins relative image paths inside the root only', () => {
    expect(joinInRoot('docs', 'img/a.png')).toBe('docs/img/a.png');
    expect(joinInRoot('docs/guide', '../shot%20one.png')).toBe('docs/shot one.png');
    expect(joinInRoot('', './a.png')).toBe('a.png');
    for (const bad of [
      '../../x.png',
      '/etc/x.png',
      'C:\\x.png',
      'https://e.com/x.png',
      'data:image/png;base64,AA',
      '\\\\srv\\x.png',
      'a.png?x=1',
      'file:///c:/x.png',
    ])
      expect(joinInRoot('docs', bad), bad).toBeNull();
    expect(parentOf('docs/a.md')).toBe('docs');
    expect(parentOf('a.md')).toBe('');
  });
});
