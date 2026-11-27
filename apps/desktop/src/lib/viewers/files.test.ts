// What the parent reads for a viewer frame (W4-01): whole files in 4 MiB parts, and an HTML
// document's resources inside its own root.

import { afterEach, describe, expect, it } from 'vitest';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { readResource, readWhole, resolveResource, resourceMime } from './files';

afterEach(() => useWorkspace(workspaceBindings));

function fakeFiles(files: Record<string, Uint8Array>) {
  const reads: [string, number, number][] = [];
  const api = {
    fsReadRange: async (_root: string, path: string, offset: number, len: number) => {
      reads.push([path, offset, len]);
      const f = files[path];
      if (!f) return { status: 'error', error: { code: 'notFound' } };
      return { status: 'ok', data: f.slice(offset, offset + Math.min(len, 4 << 20)).buffer };
    },
    fsStat: async (_root: string, paths: string[]) => ({
      status: 'ok',
      data: paths.map((p) =>
        files[p] ? { stat: { size: files[p].byteLength, isDir: false } } : { error: 'notFound' },
      ),
    }),
  } as unknown as WorkspaceApi;
  useWorkspace({ ...workspaceBindings, ...api });
  return reads;
}

describe('reading for the frames', () => {
  it('reads a whole file in 4 MiB parts into one buffer', async () => {
    const bytes = new Uint8Array(9 * 1024 * 1024).map((_, i) => i % 251);
    const reads = fakeFiles({ 'docs/a.pdf': bytes });
    const r = await readWhole({ id: 'r' }, 'docs/a.pdf', bytes.byteLength, 64 << 20);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const got = new Uint8Array(r.data);
    expect(got.byteLength).toBe(bytes.byteLength);
    // Every byte, as `toEqual` would compare them, without its per-element cost on 9 MiB
    // (seconds on a loaded machine, past the test's time-out).
    expect(got.findIndex((b, i) => b !== bytes[i])).toBe(-1);
    expect(reads.map(([, o, l]) => [o, l])).toEqual([
      [0, 4 << 20],
      [4 << 20, 4 << 20],
      [8 << 20, 1 << 20],
    ]);
  });

  it('refuses above the cap without reading, and reports a failed read', async () => {
    const reads = fakeFiles({});
    expect(await readWhole({ id: 'r' }, 'big.pdf', 65 << 20, 64 << 20)).toEqual({
      ok: false,
      error: 'tooLarge',
    });
    expect(reads).toHaveLength(0);
    expect(await readWhole({ id: 'r' }, 'gone.pdf', 10, 64 << 20)).toEqual({
      ok: false,
      error: 'unreadable',
    });
  });

  it('resolves resources inside the document root only', () => {
    expect(resolveResource('site/index.html', 'img/logo.png')).toBe('site/img/logo.png');
    expect(resolveResource('site/pages/a.html', '../css/site.css')).toBe('site/css/site.css');
    expect(resolveResource('index.html', 'a/../b.png')).toBe('b.png');
    expect(resolveResource('index.html', '../outside.png')).toBeNull();
    expect(resolveResource('site/index.html', '../../x.png')).toBeNull();
    expect(resolveResource('site/index.html', '..')).toBeNull();
  });

  it('reads images, style sheets and fonts only', async () => {
    expect(resourceMime('a.PNG')).toBe('image/png');
    expect(resourceMime('s.css')).toBe('text/css');
    expect(resourceMime('f.woff2')).toBe('font/woff2');
    for (const name of ['x.js', 'x.html', 'x.wasm', 'x.json', '.env', 'noext'])
      expect(resourceMime(name), name).toBeNull();
    const reads = fakeFiles({
      'site/img/a.png': new Uint8Array([1, 2, 3]),
      'site/app.js': new Uint8Array([1]),
    });
    expect(await readResource({ id: 'r' }, 'site/index.html', 'img/a.png')).toMatchObject({
      mime: 'image/png',
    });
    expect(await readResource({ id: 'r' }, 'site/index.html', 'app.js')).toBeNull();
    expect(await readResource({ id: 'r' }, 'site/index.html', '../../secret.png')).toBeNull();
    expect(reads.map(([p]) => p)).toEqual(['site/img/a.png']);
  });

  it('reads a model’s buffers, materials and textures, and nothing else (W5-04)', async () => {
    for (const [name, mime] of [
      ['a.bin', 'application/octet-stream'],
      ['scene.MTL', 'text/plain'],
      ['t.png', 'image/png'],
      ['t.ktx2', 'image/ktx2'],
      ['t.tga', 'image/x-tga'],
    ])
      expect(resourceMime(name ?? '', 'model'), name).toBe(mime);
    for (const name of [
      'a.svg',
      'a.css',
      'a.html',
      'a.js',
      'a.json',
      'a.env',
      '.env',
      'id_rsa',
      'a.exe',
      'a.gltf',
    ])
      expect(resourceMime(name, 'model'), name).toBeNull();
    expect(resourceMime('a.bin'), 'a static page reads no buffers').toBeNull();
    fakeFiles({
      'models/tex/a.png': new Uint8Array([1, 2]),
      'models/a.bin': new Uint8Array(20 * 1024 * 1024),
      'secret.env': new Uint8Array([1]),
    });
    expect(await readResource({ id: 'r' }, 'models/m.gltf', 'tex/a.png', 'model')).toMatchObject({
      mime: 'image/png',
    });
    // A buffer may be larger than a page's resource.
    expect((await readResource({ id: 'r' }, 'models/m.gltf', 'a.bin', 'model'))?.data.byteLength).toBe(
      20 * 1024 * 1024,
    );
    expect(await readResource({ id: 'r' }, 'models/m.gltf', '../secret.env', 'model')).toBeNull();
    expect(await readResource({ id: 'r' }, 'models/m.gltf', '../../a.png', 'model')).toBeNull();
  });
});
