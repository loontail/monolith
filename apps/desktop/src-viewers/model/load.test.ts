// One generated model of each format through the real loaders (W5-04): counts, sizes, units,
// materials, and what happens to the files beside it.

import { Box3, Mesh, MeshStandardMaterial, Points, SkinnedMesh, type Material, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import * as fx from '../../../../scripts/lib/model-fixtures.mjs';
import { load } from './testing';

function meshes(root: Object3D): Mesh[] {
  const out: Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof Mesh) out.push(o);
  });
  return out;
}

const materials = (root: Object3D) =>
  meshes(root).flatMap((m): Material[] => (Array.isArray(m.material) ? m.material : [m.material]));

const size = (box: Box3) => box.max.clone().sub(box.min).toArray();

describe('glTF', () => {
  it('a GLB with an embedded texture and a mesh used twice', async () => {
    const m = await load('ring.glb', fx.sampleGlb());
    expect(m.format).toBe('glb');
    expect(m.summary.triangles).toBe(64 * 32 * 2 + 12 * 2);
    expect(m.summary.meshes).toBe(3);
    expect(m.summary.textures).toBe(1);
    expect(m.metersPerUnit).toBe(1);
    expect(m.up).toBe('y');
    expect(m.notes).toEqual([]);
    expect(m.asked).toEqual({ files: [], images: [{ width: 128, height: 128, flipY: false }] });
  });

  it('a .gltf reads its buffer and textures beside it, and lists what it does not use', async () => {
    const files = fx.sampleGltf();
    const m = await load('parts.gltf', files['parts.gltf'], files);
    expect(m.format).toBe('gltf');
    expect(m.summary.triangles).toBe(36);
    expect(m.asked.files).toEqual(['parts.bin', 'textures/tiles a.png', 'textures/gone.png']);
    expect(m.notes).toHaveLength(2);
    expect(m.notes).toEqual(
      expect.arrayContaining([
        { kind: 'missing', name: 'textures/gone.png' },
        { kind: 'remote', name: 'https://example.com/evil.png' },
      ]),
    );
    const maps = materials(m.root).map((x) => x as MeshStandardMaterial);
    // The missing colour map shows the checker; the missing normal map is left out.
    expect(maps[0]?.map?.image).toMatchObject({ width: 128 });
    expect(maps[1]?.map?.image).toMatchObject({ width: 8, height: 8 });
    expect(maps[2]?.normalMap).toBeNull();
    expect(maps[2]?.map?.image).toMatchObject({ width: 8, height: 8 });
  });

  it('meshopt, with the real decoder', async () => {
    const m = await load('m.glb', fx.meshoptGlb());
    expect(m.summary.triangles).toBe(12);
    expect(size(m.summary.box)).toEqual([2, 1, 1]);
  });

  it('a skin shows in its pose, without its animations', async () => {
    const m = await load('skin.glb', fx.skinnedGlb());
    const skinned = meshes(m.root).find((x) => x instanceof SkinnedMesh);
    expect(skinned).toBeDefined();
    // The bent bone moves the top sideways and down.
    expect(m.summary.box.min.x).toBeLessThan(-0.5);
    expect(m.summary.box.max.y).toBeLessThan(1.95);
  });

  it('Basis textures go to the KTX2 decoder', async () => {
    const m = await load('k.glb', fx.ktx2Glb());
    const map = (materials(m.root)[0] as MeshStandardMaterial).map;
    expect(map?.image).toMatchObject({ width: 64, height: 64 });
    expect(m.notes).toEqual([]);
  });

  it('a .gltf that is a GLB, and a GLB that is a .gltf, open as what they are', async () => {
    expect((await load('a.gltf', fx.sampleGlb())).format).toBe('glb');
    await expect(load('a.glb', Buffer.from('{"asset":{"version":"2.0"}}'))).rejects.toMatchObject({
      kind: 'invalid',
    });
  });
});

describe('STL', () => {
  it('binary and ASCII read the same', async () => {
    const a = await load('b.stl', fx.stlBinary());
    const b = await load('b.stl', fx.stlAscii());
    for (const m of [a, b]) {
      expect(m.summary.triangles).toBe(12 + 64 * 32 * 2);
      expect(size(m.summary.box).map((x) => Math.round(x * 100) / 100)).toEqual([80, 50, 17]);
      expect(m.up).toBe('z');
      expect(m.metersPerUnit).toBeNull();
    }
  });

  it('a binary file whose header starts with "solid"', async () => {
    const m = await load('b.stl', fx.hostile.stlSolid());
    expect(m.summary.triangles).toBe(12 + 64 * 32 * 2);
  });

  it('bytes after the last facet do not turn it into text', async () => {
    const b = Buffer.concat([fx.hostile.stlSolid(), Buffer.alloc(7, 0x41)]);
    expect((await load('b.stl', b)).summary.triangles).toBe(12 + 64 * 32 * 2);
  });
});

describe('PLY', () => {
  it('binary and ASCII meshes with vertex colours', async () => {
    for (const [data, faces] of [
      [fx.plyBinary(), 96 * 48 * 2],
      [fx.plyAscii(), 48 * 24 * 2],
    ] as const) {
      const m = await load('r.ply', data);
      expect(m.summary.triangles).toBe(faces);
      const mesh = meshes(m.root)[0];
      expect(mesh?.geometry.hasAttribute('color')).toBe(true);
      expect(mesh?.geometry.hasAttribute('normal')).toBe(true);
    }
  });

  it('Gaussian splats show as coloured points', async () => {
    const m = await load('s.ply', fx.plySplats(500));
    expect(m.summary).toMatchObject({ points: 500, triangles: 0 });
    let points: Points | null = null;
    m.root.traverse((o) => {
      if (o instanceof Points) points = o;
    });
    expect(points).not.toBeNull();
    const color = (points as unknown as Points).geometry.getAttribute('color');
    expect(color.count).toBe(500);
    for (let i = 0; i < color.count; i++) {
      expect(color.getX(i)).toBeGreaterThanOrEqual(0);
      expect(color.getX(i)).toBeLessThanOrEqual(1);
    }
  });
});

describe('OBJ', () => {
  it('reads its MTL; a texture named by another machine’s path is looked for beside it', async () => {
    const files = fx.sampleObj();
    const m = await load('scene.obj', files['scene.obj'], files);
    expect(m.summary.triangles).toBe(12 + 48 * 24 * 2);
    expect(m.asked.files).toEqual(
      expect.arrayContaining(['scene.mtl', 'wood.png', 'missing bump.png', 'textures/missing bump.png']),
    );
    expect(m.asked.files.some((f) => f.includes(':') || f.includes('Users'))).toBe(false);
    // Decoded with the first row at the bottom, as OBJ's coordinates want.
    expect(m.asked.images).toEqual([{ width: 128, height: 128, flipY: true }]);
    expect(m.notes).toEqual([{ kind: 'missing', name: 'missing bump.png' }]);
    const [wood, red] = materials(m.root) as unknown as {
      name: string;
      map: { image: unknown; flipY: boolean } | null;
      bumpMap: unknown;
    }[];
    expect(wood).toMatchObject({ name: 'wood', bumpMap: null });
    expect(wood?.map).toMatchObject({ image: { width: 128 }, flipY: false });
    expect(red).toMatchObject({ name: 'red', map: null });
  });

  it('without its MTL it wears the plain material', async () => {
    const files = fx.sampleObj();
    const m = await load('scene.obj', files['scene.obj']);
    expect(m.notes).toEqual([{ kind: 'missing', name: 'scene.mtl' }]);
    for (const x of materials(m.root)) expect(x).toBeInstanceOf(MeshStandardMaterial);
  });
});

describe('FBX', () => {
  it('binary: compressed arrays, an embedded texture, the unit; its camera is dropped', async () => {
    const m = await load('crate.fbx', fx.fbxBinary());
    expect(m.summary.triangles).toBe(12);
    expect(m.metersPerUnit).toBe(0.01);
    expect(m.asked.files).toEqual([]);
    expect(m.asked.images).toEqual([{ width: 128, height: 128, flipY: true }]);
    expect((materials(m.root)[0] as unknown as { map: { image: unknown } }).map.image).toMatchObject({
      width: 128,
    });
    let cameras = 0;
    m.root.traverse((o) => {
      if ('isCamera' in o) cameras += 1;
    });
    expect(cameras).toBe(0);
  });

  it('ASCII: the texture beside it', async () => {
    const m = await load('crate-ascii.fbx', fx.fbxAscii(), { 'tiles.png': fx.tiles() });
    expect(m.summary.triangles).toBe(12);
    expect(m.asked.files).toEqual(['tiles.png']);
    expect(m.notes).toEqual([]);
  });

  it('an older ASCII FBX is refused', async () => {
    const old = Buffer.from(fx.fbxAscii().toString().replace('FBXVersion: 7400', 'FBXVersion: 6100'));
    await expect(load('old.fbx', old)).rejects.toMatchObject({ kind: 'invalid' });
  });
});

describe('3MF', () => {
  it('components, parts, colours, textures and the unit', async () => {
    const m = await load('plate.3mf', fx.sample3mf());
    expect(m.summary.triangles).toBe(12 + 12 + 2 * 40 * 20 * 2);
    expect(m.metersPerUnit).toBe(0.001);
    expect(m.up).toBe('z');
    expect(size(m.summary.box).map(Math.round)).toEqual([80, 60, 26]);
    expect(m.summary.textures).toBe(1);
    expect(m.asked.images).toEqual([{ width: 128, height: 128, flipY: true }]);
    expect(m.asked.files).toEqual([]);
    const painted = meshes(m.root).find((x) => x.geometry.hasAttribute('color'));
    const c = painted?.geometry.getAttribute('color');
    // Faces 0 and 1 red, 2 and 3 blue (linear).
    expect(c?.getX(0)).toBeGreaterThan(c?.getZ(0) ?? 1);
    expect(c?.getZ(6)).toBeGreaterThan(c?.getX(6) ?? 1);
  });

  it('a package without build items shows its objects', async () => {
    const one = fx.packModel(
      '<object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>',
      '',
      'inch',
    );
    const m = await load('one.3mf', one);
    expect(m.summary.triangles).toBe(1);
    expect(m.metersPerUnit).toBe(0.0254);
  });
});
