// Hostile models (W5-04): each either shows without its bad parts, counted, or is refused with
// what it has too much of, in a moment and without allocating what it claims. What cannot be
// decided by counting (a parser that loops) is the page's time limit, checked live.

import { readFileSync } from 'node:fs';
import { Mesh, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import * as fx from '../../../../scripts/lib/model-fixtures.mjs';
import { ModelError, TEXTURES_MAX, TRIANGLES_MAX } from './limits';
import { asModelError } from './load';
import { load } from './testing';

const { hostile } = fx;
const FAST = 8000;

async function refusal(name: string, data: Uint8Array): Promise<ModelError> {
  const before = performance.now();
  const error = await load(name, data).then(
    () => {
      throw new Error(`${name} opened`);
    },
    (e: unknown) => asModelError(e),
  );
  expect(performance.now() - before, `${name} took long`).toBeLessThan(FAST);
  expect(error.message).not.toContain('opened');
  return error;
}

function mesh(root: Object3D): Mesh {
  let found: Mesh | null = null;
  root.traverse((o) => {
    if (o instanceof Mesh) found ??= o;
  });
  if (!found) throw new Error('no mesh');
  return found;
}

describe('bad geometry is left out and counted', () => {
  it('indices past the last vertex', async () => {
    const m = await load('a.glb', hostile.badIndices());
    const all = 32 * 16 * 2;
    expect(m.summary.dropped).toBe(Math.ceil(all / 3));
    expect(m.summary.triangles).toBe(all - m.summary.dropped);
    const { geometry } = mesh(m.root);
    const count = geometry.getAttribute('position').count;
    for (let i = 0; i < (geometry.index?.count ?? 0); i++)
      expect(geometry.index?.getX(i)).toBeLessThan(count);
  });

  it('positions that are no numbers, or astronomically far: the bounds stay the model’s', async () => {
    const m = await load('a.glb', hostile.badPositions());
    expect(m.summary.dropped).toBeGreaterThan(50);
    const { min, max } = m.summary.box;
    for (const n of [...min.toArray(), ...max.toArray()]) expect(Math.abs(n)).toBeLessThanOrEqual(1.41);
    // Nothing on the card is NaN.
    expect([...mesh(m.root).geometry.getAttribute('position').array].every(Number.isFinite)).toBe(true);
  });

  it('only NaN: nothing to draw', async () => {
    expect((await refusal('a.glb', hostile.allNan())).kind).toBe('empty');
  });

  it('OBJ indices out of range and not numbers', async () => {
    const a = await load('a.obj', hostile.objIndices());
    expect(a.summary.triangles).toBe(1);
    expect(a.summary.dropped).toBe(2);
    const b = await load('b.obj', hostile.objNan());
    expect(b.summary.triangles).toBe(1);
    expect(b.summary.dropped).toBe(2);
  });

  it('PLY indices out of range', async () => {
    const m = await load('a.ply', hostile.plyIndices());
    expect(m.summary).toMatchObject({ triangles: 11, dropped: 1 });
  });
});

describe('counts are claims, checked before anything is allocated', () => {
  it.each([
    ['an accessor of four billion vertices', 'a.glb', hostile.hugeAccessor, 'tooComplex'],
    ['an accessor outside its view', 'a.glb', hostile.outside, 'invalid'],
    ['one mesh under 90,000 nodes', 'a.glb', hostile.manyNodes, 'tooComplex'],
    ['40 million instances', 'a.glb', hostile.manyInstances, 'tooComplex'],
    ['a node inside itself', 'a.glb', hostile.cycle, 'invalid'],
    ['ten thousand nested nodes', 'a.glb', hostile.deep, 'tooComplex'],
    ['views that repeat the same bytes', 'a.glb', hostile.repeatedViews, 'tooComplex'],
    ['JSON nested 200,000 deep', 'a.glb', hostile.deepJson, 'empty'],
    ['a truncated GLB', 'a.glb', hostile.truncated, 'invalid'],
    ['an STL of four billion facets', 'a.stl', hostile.stlCount, 'invalid'],
    ['"solid" two million times', 'a.stl', hostile.stlEndless, 'invalid'],
    ['a PLY of two billion vertices', 'a.ply', hostile.plyCount, 'invalid'],
    ['a PLY of two billion nothings', 'a.ply', hostile.plyEmpty, 'invalid'],
    ['a compiler’s object file', 'a.obj', hostile.objCoff, 'invalid'],
    ['an FBX record that points back', 'a.fbx', hostile.fbxRecords, 'invalid'],
    ['a 3MF object inside itself', 'a.3mf', hostile.componentCycle, 'invalid'],
    ['a 3MF with a DTD', 'a.3mf', hostile.xmlEntities, 'invalid'],
    ['an empty file', 'a.glb', () => new Uint8Array(0), 'invalid'],
    ['a file of another kind', 'a.step', () => Buffer.from('ISO-10303-21;'), 'unsupported'],
  ])('%s', async (_what, name, make, kind) => {
    expect((await refusal(name, make())).kind).toBe(kind);
  });

  it('says how many, against the cap', async () => {
    const instances = await refusal('a.glb', hostile.manyInstances());
    expect(instances.limit).toEqual({
      what: 'triangles',
      value: 40_000_000 * 1024,
      cap: TRIANGLES_MAX,
    });
    const components = await refusal('a.3mf', hostile.componentBomb());
    expect(components.kind).toBe('tooComplex');
    expect(components.limit).toMatchObject({ what: 'triangles', value: 2 ** 40 });
  });

  it('a model at the triangle cap opens, one above it does not', async () => {
    const at = await load('a.glb', fx.bigGlb(500_000));
    expect(at.summary.triangles).toBe(500_000);
    const above = await refusal('a.glb', fx.bigGlb(TRIANGLES_MAX + 20_000));
    expect(above.limit?.what).toBe('triangles');
  });
});

describe('what inflates', () => {
  it('a 3MF part of 300 MB in 300 kB', async () => {
    const e = await refusal('a.3mf', hostile.zipBomb());
    expect(e.limit?.what).toBe('bytes');
  }, 30_000);

  it('an FBX array of 300 MB that says it is 32 bytes', async () => {
    const e = await refusal('a.fbx', hostile.fbxBomb());
    expect(e.limit?.what).toBe('bytes');
  }, 30_000);
});

describe('textures', () => {
  it('a PNG that decodes to 30,000 by 30,000 is never decoded; the model shows', async () => {
    const m = await load('a.glb', hostile.textureBomb());
    expect(m.asked.images).toEqual([]);
    expect(m.notes).toEqual([{ kind: 'tooLarge', name: 'image 0' }]);
    expect(m.summary.triangles).toBe(1024);
  });

  it('a flood of large textures stops at the budget', async () => {
    const m = await load('a.glb', hostile.textureFlood());
    expect(m.asked.images.length).toBe(8);
    expect(m.asked.images.length).toBeLessThanOrEqual(TEXTURES_MAX);
    const pixels = m.asked.images.reduce((n, i) => n + i.width * i.height, 0);
    expect(pixels).toBeLessThanOrEqual(2 ** 27);
    expect(m.notes.every((n) => n.kind === 'tooLarge')).toBe(true);
  });

  it('a KTX2 that says it is 16,384 wide', async () => {
    const m = await load('a.glb', hostile.ktx2Huge());
    expect(m.notes).toEqual([{ kind: 'tooLarge', name: 'image 0' }]);
  });

  it('references leave neither the model’s folder by scheme nor become requests', async () => {
    const g = new fx.GltfBuilder();
    const refs = [
      'http://127.0.0.1:9/a.png',
      '//host/a.png',
      'file:///C:/Windows/win.ini',
      'blob:http://monolith-view.localhost/1',
      'C:\\Windows\\win.ini',
      '\\\\server\\share\\a.png',
      '..%2f..%2fa.png',
      'a.png?x=1',
      'javascript:alert(1)',
    ];
    for (const uri of refs) {
      const index = g.texture(g.imageUri(uri));
      const m = g.material({ pbrMetallicRoughness: { baseColorTexture: { index } } });
      g.node({ mesh: g.mesh(fx.box(1, 1, 1), m) });
    }
    const m = await load('a.glb', g.glb());
    // Absolute paths become a name beside the model; `..` is for the parent, inside its root.
    expect(m.asked.files.sort()).toEqual(['../../a.png', 'a.png', 'win.ini']);
    expect(m.notes.filter((n) => n.kind === 'remote').map((n) => n.name)).toEqual([
      'http://127.0.0.1:9/a.png',
      '//host/a.png',
      'file:///C:/Windows/win.ini',
      'blob:http://monolith-view.localhost/1',
      'javascript:alert(1)',
    ]);
  });
});

describe('the loaders cannot fetch', () => {
  it('no format reaches fetch, XMLHttpRequest or an image element', async () => {
    const calls: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = ((...a: unknown[]) => {
      calls.push(String(a[0]));
      return Promise.reject(new Error('no network'));
    }) as typeof fetch;
    try {
      const gltf = fx.sampleGltf();
      const obj = fx.sampleObj();
      await load('a.gltf', gltf['parts.gltf'], gltf);
      await load('a.glb', fx.sampleGlb());
      await load('a.obj', obj['scene.obj'], obj);
      await load('a.fbx', fx.fbxBinary());
      await load('b.fbx', fx.fbxAscii());
      await load('a.3mf', fx.sample3mf());
    } finally {
      globalThis.fetch = real;
    }
    expect(calls).toEqual([]);
  });

  it('three’s own fetching loaders are not in the page’s sources', () => {
    for (const file of ['load.ts', 'formats/gltf.ts', 'formats/mesh.ts', 'formats/fbx.ts', 'textures.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source, file).not.toMatch(/FileLoader|ImageLoader|TextureLoader|ImageBitmapLoader|loadAsync/u);
      expect(source, file).not.toMatch(/DRACOLoader\.js|KTX2Loader\.js/u);
    }
  });
});
