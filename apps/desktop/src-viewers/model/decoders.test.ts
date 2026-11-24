// The bundled wasm decoders (W5-04): Draco and Basis Universal, run as the page runs them, with
// `Function` unusable (the page's policy has no 'unsafe-eval'), on good and on hostile data.

import { readFileSync } from 'node:fs';
import { CompressedTexture, RGBA_BPTC_Format, RGBA_S3TC_DXT1_Format, type DataTexture } from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fx from '../../../../scripts/lib/model-fixtures.mjs';
import { Draco, startDraco } from './draco';
import { Ktx2, startBasis } from './ktx2';
import { asModelError } from './load';
import { load } from './testing';

const libs = new URL('../node_modules/three/examples/jsm/libs/', import.meta.url);
const wasm = (file: string) => new Uint8Array(readFileSync(new URL(file, libs))).buffer;

const real = globalThis.Function;
beforeAll(() => {
  const refuse = () => {
    throw new EvalError('code from text');
  };
  globalThis.Function = new Proxy(real, { apply: refuse, construct: refuse });
});
afterAll(() => {
  globalThis.Function = real;
});

describe('Draco', () => {
  const draco = new Draco(() => startDraco(wasm('draco/gltf/draco_decoder.wasm')));

  it('decodes a compressed GLB', async () => {
    const m = await load('d.glb', fx.dracoGlb(), {}, draco);
    expect(m.summary.triangles).toBe(48 * 24 * 2);
    expect(m.summary.vertices).toBe(49 * 25);
    const { min, max } = m.summary.box;
    expect(max.x - min.x).toBeCloseTo(2.8);
  });

  it('refuses data that lies about its counts, and garbage', async () => {
    for (const data of [fx.hostile.dracoLies(), fx.hostile.dracoGarbage()]) {
      const e = await load('d.glb', data, {}, draco).then(
        (m) => m.summary,
        (x: unknown) => asModelError(x),
      );
      // Garbage in the index gives bad triangles, which are left out; anything else is refused.
      if ('kind' in e) expect(['invalid', 'empty', 'tooComplex']).toContain(e.kind);
      else expect(e.triangles).toBeLessThanOrEqual(48 * 24 * 2);
    }
    // The decoder still works after them.
    expect((await load('d.glb', fx.dracoGlb(), {}, draco)).summary.triangles).toBe(48 * 24 * 2);
  });
});

describe('Basis Universal', () => {
  const start = () => startBasis(wasm('basis/basis_transcoder.wasm'));

  it('starts and transcodes without building code from text', async () => {
    const t = (await new Ktx2({ bptc: false, s3tc: false }, start).texture(fx.ktx2(64))) as DataTexture;
    const { data, width, height } = t.image as { data: Uint8Array; width: number; height: number };
    expect([width, height]).toEqual([64, 64]);
    // The four stripes of the fixture, as its UASTC blocks hold them.
    const at = (x: number) => [...data.subarray(x * 4, x * 4 + 4)];
    expect(at(2)).toEqual([230, 60, 60, 255]);
    expect(at(20)).toEqual([60, 190, 90, 255]);
    expect(at(40)).toEqual([60, 110, 230, 255]);
    expect(at(60)).toEqual([240, 200, 60, 255]);
  });

  it('transcodes into what the card reads', async () => {
    const bc7 = await new Ktx2({ bptc: true, s3tc: true }, start).texture(fx.ktx2(64));
    expect(bc7).toBeInstanceOf(CompressedTexture);
    expect(bc7.format).toBe(RGBA_BPTC_Format);
    const bc1 = await new Ktx2({ bptc: false, s3tc: true }, start).texture(fx.ktx2(64));
    expect(bc1.format).toBe(RGBA_S3TC_DXT1_Format);
  });

  it('refuses what its header does not bear out', async () => {
    const k = new Ktx2({ bptc: true, s3tc: true }, start);
    const garbage = fx.ktx2(64);
    garbage.fill(0xff, 80, 200);
    for (const bad of [
      fx.ktx2(64, [16384, 16384]),
      fx.ktx2(64, [0, 0]),
      garbage,
      fx.ktx2(64).subarray(0, 90),
    ])
      await expect(k.texture(new Uint8Array(bad))).rejects.toThrow();
  });

  it('says so when its wasm does not start', async () => {
    await expect(startBasis(new ArrayBuffer(8))).rejects.toThrow();
  });
});
