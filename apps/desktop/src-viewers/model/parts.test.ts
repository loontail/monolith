// The model page's own parts: what an image's header says, how a reference is read,
// the ZIP reader and its caps, the XML walk, the camera's orbit and its views, the grid, and how
// large the next frame may be.

import { zlibSync } from 'fflate';
import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import * as fx from '../../../../scripts/lib/model-fixtures.mjs';
import { walkXml } from './formats/threemf';
import { scanObj } from './formats/mesh';
import { dataUri, imageInfo } from './images';
import { Zip, resetInflateBudget, unzlibSync } from './inflate';
import { INFLATE_ONE_MAX, ModelError, TEXTURE_SIDE_MAX, openLimitMs } from './limits';
import { Orbit, anglesToward, between, wrapAngle } from './orbit';
import { FIRST_SIDE, FRAME_MAX_MS, MAX_DPR, Pacer, REFUSE_MS, pixelRatio } from './pacer';
import { Siblings, reference } from './refs';
import { formatOf } from './sniff';
import { refuse } from './textures';
import { gridStep } from './viewer';

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
const zeros = (n: number): number[] => new Array<number>(n).fill(0);

describe('image headers', () => {
  it('reads the size of each type without decoding', () => {
    expect(
      imageInfo(
        fx.png(40, 20, () => [0, 0, 0]),
        'a',
      ),
    ).toEqual({ kind: 'png', width: 40, height: 20 });
    expect(imageInfo(fx.ktx2(64), 'a')).toEqual({ kind: 'ktx2', width: 64, height: 64 });
    // JPEG: an APP0 segment, then SOF2.
    const jpeg = bytes(
      [0xff, 0xd8, 0xff, 0xe0, 0, 6, 1, 2, 3, 4, 0xff, 0xc2, 0, 17, 8, 2, 0, 3, 0, 3],
      zeros(40),
    );
    expect(imageInfo(jpeg, 'a')).toEqual({ kind: 'jpeg', width: 768, height: 512 });
    const vp8x = bytes(
      'RIFF',
      [0, 0, 0, 0],
      'WEBPVP8X',
      [10, 0, 0, 0, 0, 0, 0, 0, 99, 0, 0, 49, 0, 0],
      zeros(8),
    );
    expect(imageInfo(vp8x, 'a')).toEqual({ kind: 'webp', width: 100, height: 50 });
    expect(imageInfo(bytes('GIF89a', [16, 0, 8, 0], zeros(30)), 'a')).toEqual({
      kind: 'gif',
      width: 16,
      height: 8,
    });
    const bmp = bytes('BM', zeros(12), [40, 0, 0, 0, 5, 0, 0, 0, 0xfa, 0xff, 0xff, 0xff], zeros(20));
    expect(imageInfo(bmp, 'a')).toEqual({ kind: 'bmp', width: 5, height: 6 });
    const tga = bytes([0, 0, 2], zeros(9), [0, 1, 128, 0, 24, 0], zeros(20));
    expect(imageInfo(tga, 'a.TGA')).toEqual({ kind: 'tga', width: 256, height: 128 });
    expect(imageInfo(tga, 'a.png'), 'TGA has no magic').toBeNull();
  });

  it('knows nothing of anything else', () => {
    for (const b of [
      bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      bytes('II*\0', zeros(40)),
      bytes([0xff, 0xd8, 0xff], zeros(60)),
      bytes('RIFF', [0, 0, 0, 0], 'WEBPxxxx', zeros(20)),
      new Uint8Array(4),
    ])
      expect(imageInfo(b, 'a')).toBeNull();
  });

  it('refuses by size, count and sum', () => {
    const none = { count: 0, pixels: 0 };
    expect(refuse({ kind: 'png', width: 4096, height: 4096 }, none)).toBeNull();
    expect(refuse({ kind: 'png', width: TEXTURE_SIDE_MAX + 1, height: 1 }, none)).toBe('tooLarge');
    expect(refuse({ kind: 'png', width: 8192, height: 8193 }, none)).toBe('tooLarge');
    expect(refuse({ kind: 'png', width: 8, height: 8 }, { count: 256, pixels: 0 })).toBe('tooLarge');
    expect(refuse({ kind: 'png', width: 8192, height: 8192 }, { count: 2, pixels: 2 ** 27 - 1 })).toBe(
      'tooLarge',
    );
    expect(refuse(null, none)).toBe('unsupported');
  });

  it('decodes data: addresses', () => {
    expect([...(dataUri('data:image/png;base64,AQID') ?? [])]).toEqual([1, 2, 3]);
    expect([...(dataUri('data:,a%20b') ?? [])]).toEqual([97, 32, 98]);
    expect(dataUri('data:image/png;base64,***')).toBeNull();
    expect(dataUri('a.png')).toBeNull();
  });
});

describe('references', () => {
  it('reads paths beside the model', () => {
    expect(reference('a/./b/../c.png', false)).toEqual({ kind: 'paths', paths: ['a/c.png'] });
    expect(reference('..\\tex\\a.png', false)).toEqual({ kind: 'paths', paths: ['../tex/a.png'] });
    expect(reference('a%20b.png', true)).toEqual({ kind: 'paths', paths: ['a b.png'] });
    expect(reference('a%20b.png', false), 'a plain name keeps its %').toEqual({ kind: 'bad' });
    expect(reference('D:\\art\\wood.png', false, ['textures', ''])).toEqual({
      kind: 'paths',
      paths: ['wood.png', 'textures/wood.png'],
    });
    expect(reference('/usr/share/wood.png', false)).toEqual({ kind: 'paths', paths: ['wood.png'] });
  });

  it('never makes an address of one', () => {
    for (const r of ['https://x/a', 'HTTP:a', '//x/a.png', 'ftp://x', 'blob:x', 'about:blank'])
      expect(reference(r, true), r).toEqual({ kind: 'remote' });
    for (const r of ['', ' ', '%', 'a\u0000b', 'x'.repeat(2000)])
      expect(reference(r, true), r).toEqual({ kind: 'bad' });
  });

  it('asks for each file once, and for a bounded number', async () => {
    let asked = 0;
    const s = new Siblings(() => {
      asked += 1;
      return Promise.resolve(null);
    });
    for (let i = 0; i < 400; i++) await s.read(`t${i}.png`, false);
    await s.read('t0.png', false);
    expect(asked).toBe(256);
    expect(s.notes.length).toBe(200);
  });

  it('cleans the names it lists', () => {
    const s = new Siblings(() => Promise.resolve(null));
    s.note('missing', `a\u0007${'b'.repeat(400)}`);
    expect(s.notes[0]?.name.length).toBeLessThanOrEqual(161);
    expect(s.notes[0]?.name).not.toContain('\u0007');
  });
});

describe('formats', () => {
  it('by name, held against the first bytes', () => {
    expect(formatOf('A.STL', bytes('solid x'))).toBe('stl');
    expect(formatOf('avatar.vrm', fx.sampleGlb())).toBe('glb');
    expect(() => formatOf('a.3mf', bytes('not a zip'))).toThrow(ModelError);
    expect(() => formatOf('a.ply', bytes('plyx'))).toThrow(ModelError);
    expect(() => formatOf('noext', bytes('x'))).toThrow(ModelError);
  });

  it('scans an OBJ’s lines', () => {
    const s = scanObj(bytes('mtllib a b.mtl\nv 1 2 3\n  f 1 2 3 4 5\nf 1/1 2/2 3/3\nfoo\nvn 1 2 3\n'));
    expect(s).toEqual({ triangles: 4, vertices: 1, libraries: ['a b.mtl'] });
  });
});

describe('inflating', () => {
  it('reads a ZIP’s entries, by name without case', () => {
    resetInflateBudget();
    const z = new Zip(new Uint8Array(fx.zip({ 'A/b.txt': Buffer.from('hello') })));
    expect(new TextDecoder().decode(z.read('/a/B.TXT', 100) ?? new Uint8Array())).toBe('hello');
    expect(z.read('missing', 100)).toBeNull();
    expect(z.names('.txt')).toEqual(['a/b.txt']);
    expect(() => z.read('a/b.txt', 4)).toThrow(/bytes/u);
  });

  it('refuses a directory that does not fit', () => {
    const good = new Uint8Array(fx.zip({ a: Buffer.from('x') }));
    expect(() => new Zip(good.slice(0, good.length - 10))).toThrow(ModelError);
    const bad = good.slice();
    new DataView(bad.buffer).setUint32(bad.length - 6, 0xfffffff0, true);
    expect(() => new Zip(bad)).toThrow(ModelError);
  });

  it('inflates to the cap and the budget, not further', () => {
    resetInflateBudget();
    const ok = unzlibSync(zlibSync(new Uint8Array(1000).fill(7)));
    expect(ok.length).toBe(1000);
    expect(ok[999]).toBe(7);
    const bomb = zlibSync(new Uint8Array(INFLATE_ONE_MAX + 1), { level: 1 });
    expect(() => unzlibSync(bomb)).toThrow(/bytes/u);
    resetInflateBudget();
    const half = zlibSync(new Uint8Array(200 * 1024 * 1024), { level: 1 });
    unzlibSync(half);
    unzlibSync(half);
    expect(() => unzlibSync(half), 'the file’s budget').toThrow(/bytes/u);
    resetInflateBudget();
  }, 30_000);
});

describe('XML', () => {
  const walk = (xml: string) => {
    const out: string[] = [];
    walkXml(
      xml,
      (t) => out.push(`${t.name}${t.get('a') !== null ? `=${t.get('a')}` : ''}`),
      (n) => out.push(`/${n}`),
    );
    return out;
  };

  it('walks tags, whatever their prefix, quotes and comments', () => {
    expect(walk('<?xml version="1.0"?><m:x a="1 &amp; 2"><!-- <y/> --><y a=\'>\'/></m:x>')).toEqual([
      'x=1 & 2',
      'y=>',
      '/y',
      '/x',
    ]);
    expect(walk('<x ba="1" p:a="2"/>')[0], 'a whole name').toBe('x=2');
    expect(walk('<x a="&#65;&#x42;&lol;"/>')[0]).toBe('x=AB&lol;');
  });

  it('refuses what is not finished, DTDs and endless depth', () => {
    for (const bad of ['<x', '<x a="', '<!-- x', '<?xml', '<!DOCTYPE x><x/>', '<a>'.repeat(100)])
      expect(() => walk(bad), bad.slice(0, 20)).toThrow(ModelError);
  });
});

describe('the camera', () => {
  it('fits, turns, pans and zooms within limits', () => {
    const camera = new PerspectiveCamera(40, 2, 0.01, 100);
    const o = new Orbit();
    o.fit(1, 40, 2);
    o.apply(camera);
    const wide = o.distance;
    expect(camera.position.length()).toBeCloseTo(wide);
    expect(camera.near).toBeGreaterThan(0);
    expect(camera.far).toBeGreaterThan(camera.position.length() + 1);
    o.fit(1, 40, 0.25);
    expect(o.distance, 'a narrow view needs more room').toBeGreaterThan(wide * 2);
    o.turn(0, 1e9, 400);
    expect(o.phi).toBeGreaterThan(0);
    o.turn(0, -1e9, 400);
    expect(o.phi).toBeLessThan(Math.PI);
    for (let i = 0; i < 500; i++) o.dolly(0.5);
    expect(o.distance).toBeCloseTo(0.002);
    for (let i = 0; i < 500; i++) o.dolly(2);
    expect(o.distance).toBeCloseTo(100);
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) o.dolly(bad);
    expect(o.distance).toBeCloseTo(100);
    o.apply(camera);
    for (let i = 0; i < 1000; i++) o.pan(1e6, 1e6, 100, camera);
    expect(o.target.length()).toBeLessThanOrEqual(20.001);
  });

  it('looks from a face, an edge or a corner of the view cube', () => {
    const camera = new PerspectiveCamera(40, 1.5, 0.01, 100);
    const o = new Orbit();
    o.fit(1, 40, 1.5);
    const from = (x: number, y: number, z: number) => {
      const { theta, phi } = anglesToward(x, y, z);
      o.set(o.fitted(theta, phi, 40, 1.5));
      o.apply(camera);
      return camera.position.clone().normalize();
    };
    for (const [x, y, z] of [
      [0, 0, 1],
      [1, 0, 0],
      [0, 0, -1],
      [-1, 0, 0],
      [1, 1, 1],
      [-1, -1, 0],
      [0, 1, -1],
    ]) {
      const at = from(x, y, z);
      const want = new Vector3(x, y, z).normalize();
      expect(at.distanceTo(want), `${x} ${y} ${z}`).toBeLessThan(1e-6);
    }
    // Straight above, the front is at the foot of the view: the camera's up points to the back.
    from(0, 1, 0);
    expect(camera.position.y).toBeGreaterThan(0.99 * camera.position.length());
    expect(new Vector3().setFromMatrixColumn(camera.matrixWorld, 1).z).toBeLessThan(-0.99);
    expect(o.target.length(), 'a view looks at the whole model').toBe(0);
  });

  it('flies the short way round', () => {
    const at = (theta: number) => ({ theta, phi: 1, distance: 3, target: new Vector3() });
    const half = between(at(3), at(-3), 0.5);
    expect(Math.abs(wrapAngle(half.theta))).toBeGreaterThan(3);
    expect(between(at(0), at(1), 0).theta).toBe(0);
    expect(between(at(0), at(1), 1).theta).toBe(1);
    expect(between(at(0), at(1), 7).theta, 'never past the end').toBe(1);
    for (const angle of [-10, -Math.PI, 0, Math.PI, 10]) {
      const w = wrapAngle(angle);
      expect(w).toBeGreaterThan(-Math.PI);
      expect(w).toBeLessThanOrEqual(Math.PI);
      expect(Math.cos(w)).toBeCloseTo(Math.cos(angle));
    }
    const o = new Orbit();
    o.fit(1, 40, 1);
    o.turn(1e7, 0, 100);
    expect(Math.abs(o.theta), 'turning keeps the angle in one turn').toBeLessThanOrEqual(Math.PI);
  });

  it('the grid steps by 1, 2 and 5', () => {
    expect(gridStep(80)).toBe(10);
    expect(gridStep(1)).toBeCloseTo(0.1);
    expect(gridStep(0.0032)).toBeCloseTo(0.0002);
    expect(gridStep(45)).toBe(5);
    for (const none of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(gridStep(none)).toBe(0);
  });
});

describe('the pace of frames', () => {
  /** A card that needs `perPixel` ms for each pixel and `fixed` ms for the rest. */
  const run = (perPixel: number, fixed: number, w = 1600, h = 900) => {
    const p = new Pacer();
    p.restart(w, h);
    const drawn: number[] = [];
    for (let i = 0; i < 60; i++) {
      const ms = fixed + perPixel * w * h * p.scale ** 2;
      drawn.push(ms);
      const v = p.measured(ms, false);
      if (v !== 'ramping') return { p, drawn, v };
    }
    throw new Error('never ready');
  };

  it('starts tiny and reaches full size quickly on a light model', () => {
    const { p, drawn, v } = run(1e-6, 0.5);
    expect(v).toBe('ready');
    expect(p.scale).toBe(1);
    expect(drawn.length).toBeLessThanOrEqual(5);
    const first = new Pacer();
    first.restart(1600, 900);
    expect(1600 * first.scale).toBeCloseTo(FIRST_SIDE);
  });

  it('reaches full size on a model whose cost is its vertices', () => {
    expect(run(1e-6, 35).p.scale).toBe(1);
  });

  it('never submits a frame predicted above the limit', () => {
    // At full size this one would hold the card for 144 seconds.
    const { p, drawn, v } = run(0.1, 1);
    expect(v).toBe('ready');
    expect(p.scale).toBeLessThan(0.1);
    for (const ms of drawn) expect(ms).toBeLessThanOrEqual(FRAME_MAX_MS * 1.01);
  });

  it('refuses a model whose tiny frame already takes seconds', () => {
    expect(run(0, REFUSE_MS + 1).v).toBe('refused');
  });

  it('shrinks a view that gets slow while it turns, and sharpens it at rest', () => {
    const { p } = run(1e-6, 0.5);
    expect(p.measured(400, true)).toBe('ready');
    const small = p.scale;
    expect(small).toBeLessThan(0.5);
    for (let i = 0; i < 20; i++) p.measured(5, false);
    expect(p.scale).toBe(1);
  });

  it('a view at rest reaches full size though each frame waits for the card', () => {
    // Every frame takes 70 ms whatever its size: four refreshes of a 60 Hz screen.
    const { p } = run(0, 70);
    for (let i = 0; i < 20 && p.scale < 1; i++) p.measured(70, false);
    expect(p.scale).toBe(1);
  });

  it('a view at rest grows only while the next frame stays under the limit', () => {
    const { p } = run(1e-3, 1);
    for (let i = 0; i < 40; i++) {
      const ms = 1 + 1e-3 * 1600 * 900 * p.scale ** 2;
      expect(ms).toBeLessThanOrEqual(FRAME_MAX_MS * 1.01);
      p.measured(ms, false);
    }
    expect(p.scale).toBeLessThan(1);
    expect(p.scale).toBeGreaterThan(0.25);
  });

  it('a full-size frame is CSS size times the device pixel ratio', () => {
    const p = new Pacer();
    p.restart(1, 1);
    expect(p.scale).toBe(1);
    expect(p.ratio(1)).toBe(1);
    expect(p.ratio(1.25)).toBe(1.25);
    expect(p.ratio(1.5)).toBe(1.5);
    expect(p.ratio(3)).toBe(MAX_DPR);
    expect(pixelRatio(0)).toBe(1);
    expect(pixelRatio(Number.NaN)).toBe(1);
  });

  it('a file’s time to open grows with it, to a limit', () => {
    expect(openLimitMs(0)).toBe(30_000);
    expect(openLimitMs(60 * 1024 * 1024)).toBe(60_000);
    expect(openLimitMs(1024 ** 3)).toBe(180_000);
  });
});
