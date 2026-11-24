// Generated 3D models for the model page's tests and live checks (W5-04): one of each format,
// large ones, and hostile ones. Everything is made here from formulas; nothing is downloaded
// or copied from another model.
//
//   node scripts/lib/model-fixtures.mjs <folder>    # writes the files of `modelFiles()`

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync, deflateSync } from 'node:zlib';

// ---- bytes -------------------------------------------------------------------------------

const ascii = (s) => Buffer.from(s, 'latin1');
const u16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};
const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
const floats = (list) => Buffer.from(new Float32Array(list).buffer);
const pad = (b, to, fill = 0) => Buffer.concat([b, Buffer.alloc((to - (b.length % to)) % to, fill)]);

/** A PNG from `at(x, y)` → [r, g, b]; `size` overrides the header's dimensions (a bomb's). */
export function png(w, h, at, size = [w, h]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([ascii(type), data]);
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size[0], 0);
  ihdr.writeUInt32BE(size[1], 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) raw.set(at(x, y), y * (w * 3 + 1) + 1 + x * 3);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Blue and white tiles with a red first corner, so a flipped texture shows. */
export function tiles(size = 128, n = 8) {
  const cell = size / n;
  return png(size, size, (x, y) => {
    const i = Math.floor(x / cell);
    const j = Math.floor(y / cell);
    if (i === 0 && j === 0) return [220, 50, 40];
    return (i + j) % 2 ? [40, 110, 210] : [235, 240, 245];
  });
}

/** Brown rings. */
export function wood(size = 128) {
  return png(size, size, (x, y) => {
    const r = Math.sin(Math.hypot(x - size / 2, (y - size / 3) * 2) / 4);
    const k = 0.75 + 0.2 * r;
    return [Math.round(190 * k), Math.round(130 * k), Math.round(75 * k)];
  });
}

// ---- shapes ------------------------------------------------------------------------------

/** { positions, normals, uvs, indices } of a torus in the XY plane. */
export function torus(R = 1, r = 0.4, segments = 64, sides = 32) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    for (let j = 0; j <= sides; j++) {
      const b = (j / sides) * Math.PI * 2;
      const n = [Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b), Math.sin(b)];
      positions.push(R * Math.cos(a) + r * n[0], R * Math.sin(a) + r * n[1], r * n[2]);
      normals.push(...n);
      uvs.push((i / segments) * 4, j / sides);
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * (sides + 1) + j;
      const b = a + sides + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return { positions, normals, uvs, indices };
}

/** A box of size x, y, z with its base corner at the origin. */
export function box(x = 1, y = 1, z = 1) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const faces = [
    [[1, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]],
    [[-1, 0, 0], [0, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 0]],
    [[0, -1, 0], [0, 0, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [0, 0, 1], [1, 0, 0], [0, 1, 0]],
    [[0, 0, -1], [0, 0, 0], [0, 1, 0], [1, 0, 0]],
  ];
  for (const [n, o, u, v] of faces) {
    const base = positions.length / 3;
    for (const [s, t] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      positions.push(
        (o[0] + u[0] * s + v[0] * t) * x,
        (o[1] + u[1] * s + v[1] * t) * y,
        (o[2] + u[2] * s + v[2] * t) * z,
      );
      normals.push(...n);
      uvs.push(s, t);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { positions, normals, uvs, indices };
}

/** A wavy sheet of `n` x `n` quads (2 n² triangles), about 10 across. */
export function sheet(n) {
  const positions = new Float32Array((n + 1) ** 2 * 3);
  const normals = new Float32Array((n + 1) ** 2 * 3);
  const indices = new Uint32Array(n * n * 6);
  let p = 0;
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const x = (i / n - 0.5) * 10;
      const z = (j / n - 0.5) * 10;
      const k = 1.3;
      positions.set([x, Math.sin(x * k) * Math.cos(z * k) * 0.8, z], p);
      const dx = Math.cos(x * k) * Math.cos(z * k) * 0.8 * k;
      const dz = -Math.sin(x * k) * Math.sin(z * k) * 0.8 * k;
      const l = Math.hypot(dx, 1, dz);
      normals.set([-dx / l, 1 / l, -dz / l], p);
      p += 3;
    }
  }
  let q = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      indices.set([a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2], q);
      q += 6;
    }
  }
  return { positions, normals, uvs: null, indices };
}

// ---- glTF --------------------------------------------------------------------------------

/** Builds a glTF's JSON and one buffer. */
export class GltfBuilder {
  constructor() {
    this.parts = [];
    this.length = 0;
    this.json = {
      asset: { version: '2.0', generator: 'monolith model-fixtures' },
      scene: 0,
      scenes: [{ nodes: [] }],
      nodes: [],
      meshes: [],
      materials: [],
      accessors: [],
      bufferViews: [],
      buffers: [],
    };
  }

  view(bytes) {
    const b = pad(Buffer.from(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength ?? bytes.length), 4);
    const length = bytes.byteLength ?? bytes.length;
    this.json.bufferViews.push({ buffer: 0, byteOffset: this.length, byteLength: length });
    this.parts.push(b);
    this.length += b.length;
    return this.json.bufferViews.length - 1;
  }

  accessor(list, type, componentType = 5126) {
    const Class = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array }[componentType];
    const data = list instanceof Class ? list : new Class(list);
    const items = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    this.json.accessors.push({ bufferView: this.view(data), componentType, count: data.length / items, type });
    return this.json.accessors.length - 1;
  }

  image(bytes, mimeType = 'image/png') {
    this.json.images ??= [];
    this.json.images.push({ bufferView: this.view(bytes), mimeType });
    return this.json.images.length - 1;
  }

  imageUri(uri) {
    this.json.images ??= [];
    this.json.images.push({ uri });
    return this.json.images.length - 1;
  }

  texture(source, extensions) {
    this.json.textures ??= [];
    this.json.textures.push(extensions ? { extensions } : { source });
    return this.json.textures.length - 1;
  }

  material(def) {
    this.json.materials.push(def);
    return this.json.materials.length - 1;
  }

  mesh(shape, material) {
    const attributes = { POSITION: this.accessor(shape.positions, 'VEC3') };
    if (shape.normals) attributes.NORMAL = this.accessor(shape.normals, 'VEC3');
    if (shape.uvs) attributes.TEXCOORD_0 = this.accessor(shape.uvs, 'VEC2');
    const primitive = { attributes, indices: this.accessor(shape.indices, 'SCALAR', 5125) };
    if (material !== undefined) primitive.material = material;
    this.json.meshes.push({ primitives: [primitive] });
    return this.json.meshes.length - 1;
  }

  node(def, root = true) {
    this.json.nodes.push(def);
    const i = this.json.nodes.length - 1;
    if (root) this.json.scenes[0].nodes.push(i);
    return i;
  }

  bin() {
    return Buffer.concat(this.parts);
  }

  glb() {
    const bin = this.bin();
    this.json.buffers = [{ byteLength: bin.length }, ...this.json.buffers.slice(1)];
    return packGlb(this.json, bin);
  }

  /** The JSON with its buffer in `uri`. */
  gltf(uri) {
    this.json.buffers = [{ uri, byteLength: this.length }];
    return Buffer.from(JSON.stringify(this.json, null, 1));
  }
}

export function packGlb(json, bin) {
  const text = pad(Buffer.from(typeof json === 'string' ? json : JSON.stringify(json)), 4, 0x20);
  const chunks = [u32(text.length), u32(0x4e4f534a), text];
  if (bin) chunks.push(u32(bin.length), u32(0x004e4942), bin);
  const body = Buffer.concat(chunks);
  return Buffer.concat([ascii('glTF'), u32(2), u32(12 + body.length), body]);
}

/** A textured torus, a metal box and a red one, instanced. */
export function sampleGlb() {
  const g = new GltfBuilder();
  const tex = g.texture(g.image(tiles()));
  const tiled = g.material({
    pbrMetallicRoughness: { baseColorTexture: { index: tex }, metallicFactor: 0, roughnessFactor: 0.5 },
  });
  const metal = g.material({
    pbrMetallicRoughness: { baseColorFactor: [0.9, 0.75, 0.4, 1], metallicFactor: 1, roughnessFactor: 0.25 },
  });
  const ring = g.mesh(torus(), tiled);
  const block = g.mesh(box(0.8, 0.8, 0.8), metal);
  g.node({ mesh: ring, translation: [0, 1.4, 0] });
  g.node({ mesh: block, translation: [-0.4, 0, -0.4] });
  g.node({ mesh: block, translation: [1.2, 0, 0.2], scale: [0.5, 1.5, 0.5] });
  return g.glb();
}

/** A .gltf with a buffer and a texture beside it, one missing and one remote texture. */
export function sampleGltf() {
  const g = new GltfBuilder();
  const good = g.texture(g.imageUri('textures/tiles%20a.png'));
  const gone = g.texture(g.imageUri('textures/gone.png'));
  const far = g.texture(g.imageUri('https://example.com/evil.png'));
  const of = (index) =>
    g.material({ pbrMetallicRoughness: { baseColorTexture: { index }, metallicFactor: 0, roughnessFactor: 0.8 } });
  const normal = g.material({
    pbrMetallicRoughness: { baseColorTexture: { index: far }, metallicFactor: 0 },
    normalTexture: { index: gone },
  });
  for (const [i, m] of [of(good), of(gone), normal].entries())
    g.node({ mesh: g.mesh(box(1, 1, 1), m), translation: [i * 1.4, 0, 0] });
  return {
    'parts.gltf': g.gltf('parts.bin'),
    'parts.bin': g.bin(),
    'textures/tiles a.png': tiles(),
  };
}

const varint = (n) => {
  const out = [];
  let x = n;
  do {
    out.push((x & 0x7f) | (x > 0x7f ? 0x80 : 0));
    x >>>= 7;
  } while (x > 0);
  return Buffer.from(out);
};

/** A mesh in Draco's sequential encoding, uncompressed inside (bitstream 2.2). */
export function draco(shape, counts = {}) {
  const points = shape.positions.length / 3;
  const faces = shape.indices.length / 3;
  const index = points < 256 ? Buffer.from(shape.indices) : Buffer.from(new Uint16Array(shape.indices).buffer);
  const attribute = (type, id) => Buffer.concat([Buffer.from([type, 9, 3, 0]), varint(id)]);
  return Buffer.concat([
    ascii('DRACO'),
    Buffer.from([2, 2, 1, 0, 0, 0]),
    varint(counts.faces ?? faces),
    varint(counts.points ?? points),
    Buffer.from([1]),
    index,
    Buffer.from([1]),
    varint(2),
    attribute(0, 0),
    attribute(1, 1),
    Buffer.from([0, 0]),
    floats(shape.positions),
    floats(shape.normals),
  ]);
}

export function dracoGlb(counts) {
  const g = new GltfBuilder();
  const shape = torus(1, 0.4, 48, 24);
  const view = g.view(draco(shape, counts));
  const n = shape.positions.length / 3;
  g.json.accessors.push(
    { componentType: 5126, count: n, type: 'VEC3', min: [-1.4, -1.4, -0.4], max: [1.4, 1.4, 0.4] },
    { componentType: 5126, count: n, type: 'VEC3' },
    { componentType: 5125, count: shape.indices.length, type: 'SCALAR' },
  );
  const material = g.material({ pbrMetallicRoughness: { baseColorFactor: [0.3, 0.7, 0.45, 1], metallicFactor: 0.1 } });
  g.json.meshes.push({
    primitives: [
      {
        attributes: { POSITION: 0, NORMAL: 1 },
        indices: 2,
        material,
        extensions: { KHR_draco_mesh_compression: { bufferView: view, attributes: { POSITION: 0, NORMAL: 1 } } },
      },
    ],
  });
  g.json.extensionsUsed = g.json.extensionsRequired = ['KHR_draco_mesh_compression'];
  g.node({ mesh: 0, rotation: [0.7071, 0, 0, 0.7071] });
  return g.glb();
}

/** A KTX2 with Basis UASTC blocks of one colour each (mode 8), in 4 stripes. */
export function ktx2(size = 64, dims = [size, size]) {
  const blocks = size / 4;
  const data = Buffer.alloc(blocks * blocks * 16);
  const colors = [[230, 60, 60], [60, 190, 90], [60, 110, 230], [240, 200, 60]];
  for (let y = 0; y < blocks; y++) {
    for (let x = 0; x < blocks; x++) {
      const [r, g, b] = colors[Math.floor((x / blocks) * 4)];
      let bits = 0n;
      let at = 0n;
      const put = (v, n) => {
        bits |= BigInt(v) << at;
        at += BigInt(n);
      };
      put(0x17, 5); // mode 8: a solid colour
      for (const c of [r, g, b, 255]) put(c, 8);
      put(1, 1); // ETC1 hints: differential,
      put(0, 3); // intensity,
      put(0, 2); // selector,
      for (const c of [r, g, b]) put(c >> 3, 5); // base colour
      const o = (y * blocks + x) * 16;
      data.writeBigUInt64LE(bits & 0xffffffffffffffffn, o);
      data.writeBigUInt64LE(bits >> 64n, o + 8);
    }
  }
  const dfd = Buffer.concat([
    u32(44),
    u32(0),
    u16(2),
    u16(40),
    Buffer.from([166, 1, 2, 0]),
    Buffer.from([3, 3, 0, 0]),
    Buffer.from([16, 0, 0, 0, 0, 0, 0, 0]),
    u16(0),
    Buffer.from([127, 0]),
    u32(0),
    u32(0),
    u32(0xffffffff),
  ]);
  const header = 80 + 24;
  const start = Math.ceil((header + dfd.length) / 16) * 16;
  return Buffer.concat([
    Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]),
    u32(0),
    u32(1),
    u32(dims[0]),
    u32(dims[1]),
    u32(0),
    u32(0),
    u32(1),
    u32(1),
    u32(0),
    u32(header),
    u32(dfd.length),
    u32(0),
    u32(0),
    u64(0),
    u64(0),
    u64(start),
    u64(data.length),
    u64(data.length),
    dfd,
    Buffer.alloc(start - header - dfd.length),
    data,
  ]);
}

export function ktx2Glb(texture = ktx2()) {
  const g = new GltfBuilder();
  const source = g.image(texture, 'image/ktx2');
  const tex = g.texture(0, { KHR_texture_basisu: { source } });
  const m = g.material({
    pbrMetallicRoughness: { baseColorTexture: { index: tex }, metallicFactor: 0, roughnessFactor: 0.9 },
  });
  g.json.extensionsUsed = g.json.extensionsRequired = ['KHR_texture_basisu'];
  g.node({ mesh: g.mesh(box(2, 2, 2), m) });
  return g.glb();
}

/** A box compressed with meshopt (its encoder's output, made once by hand). */
export const MESHOPT = {
  // 24 vertices of 12 bytes (positions of box(2, 1, 1)), mode ATTRIBUTES.
  positions: 'oAAAAAUAwAzzf4B/gH8zDAAAgH+AAAAFMwwAwP////8M8wAA/////wUzDADAfn1+fQzzAAB+fX59AAAFDPMzDP////////8AwAAA/wUM8zMMfn1+fX59fgDAAAB9AAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAA=',
  // 36 indices of 2 bytes, mode TRIANGLES.
  indices: '4fAA8ADwAPAA8ADwAAB2h1ZneKmGZYlomAFpAAA=',
};

export function meshoptGlb() {
  const g = new GltfBuilder();
  const raw = { positions: Buffer.from(MESHOPT.positions, 'base64'), indices: Buffer.from(MESHOPT.indices, 'base64') };
  const source = [g.view(raw.positions), g.view(raw.indices)].map((i) => g.json.bufferViews[i]);
  g.json.bufferViews = [];
  g.json.buffers = [{}, { byteLength: 24 * 12 + 36 * 2, extensions: { EXT_meshopt_compression: { fallback: true } } }];
  const packed = (view, byteOffset, count, byteStride, mode) =>
    g.json.bufferViews.push({
      buffer: 1,
      byteOffset,
      byteLength: count * byteStride,
      extensions: {
        EXT_meshopt_compression: { buffer: 0, byteOffset: view.byteOffset, byteLength: view.byteLength, byteStride, count, mode },
      },
    });
  packed(source[0], 0, 24, 12, 'ATTRIBUTES');
  packed(source[1], 24 * 12, 36, 2, 'TRIANGLES');
  g.json.accessors.push(
    { bufferView: 0, componentType: 5126, count: 24, type: 'VEC3', min: [0, 0, 0], max: [2, 1, 1] },
    { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' },
  );
  g.json.meshes.push({ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] });
  g.json.extensionsUsed = g.json.extensionsRequired = ['EXT_meshopt_compression'];
  g.node({ mesh: 0 });
  return g.glb();
}

/** A skinned strip of two bones, the second bent. */
export function skinnedGlb() {
  const g = new GltfBuilder();
  const positions = [];
  const joints = [];
  const weights = [];
  const indices = [];
  for (let i = 0; i <= 10; i++) {
    for (const x of [-0.3, 0.3]) {
      positions.push(x, i * 0.2, 0);
      const w = Math.min(1, Math.max(0, (i - 3) / 4));
      joints.push(0, 1, 0, 0);
      weights.push(1 - w, w, 0, 0);
    }
    if (i < 10) indices.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const attributes = {
    POSITION: g.accessor(positions, 'VEC3'),
    JOINTS_0: g.accessor(joints, 'VEC4', 5123),
    WEIGHTS_0: g.accessor(weights, 'VEC4'),
  };
  g.json.meshes.push({ primitives: [{ attributes, indices: g.accessor(indices, 'SCALAR', 5125) }] });
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const second = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1, 0, 1];
  g.json.skins = [{ joints: [1, 2], inverseBindMatrices: g.accessor([...identity, ...second], 'MAT4') }];
  g.node({ mesh: 0, skin: 0 });
  g.node({ children: [2] });
  g.node({ translation: [0, 1, 0], rotation: [0, 0, 0.382683, 0.92388] }, false);
  return g.glb();
}

/** A GLB of about `triangles` triangles. */
export function bigGlb(triangles) {
  const g = new GltfBuilder();
  const m = g.material({
    pbrMetallicRoughness: { baseColorFactor: [0.35, 0.55, 0.8, 1], metallicFactor: 0.1, roughnessFactor: 0.5 },
  });
  g.node({ mesh: g.mesh(sheet(Math.round(Math.sqrt(triangles / 2))), m) });
  return g.glb();
}

// ---- STL ---------------------------------------------------------------------------------

const corner = (s, i) => [s.positions[i * 3], s.positions[i * 3 + 1], s.positions[i * 3 + 2]];
function faceNormal(a, b, c) {
  const u = b.map((x, i) => x - a[i]);
  const v = c.map((x, i) => x - a[i]);
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(...n) || 1;
  return n.map((x) => x / l);
}

/** A plate with a ring on it, in millimetres, Z up. */
function bracket() {
  const plate = box(80, 50, 8);
  const ring = torus(16, 5, 64, 32);
  const offset = plate.positions.length / 3;
  return {
    positions: [...plate.positions, ...ring.positions.map((x, i) => x + [40, 25, 12][i % 3])],
    indices: [...plate.indices, ...ring.indices.map((i) => i + offset)],
  };
}

export function stlBinary(shape = bracket(), { header = 'monolith', count } = {}) {
  const n = shape.indices.length / 3;
  const out = Buffer.alloc(84 + n * 50);
  out.write(header, 0, 'latin1');
  out.writeUInt32LE(count ?? n, 80);
  for (let f = 0; f < n; f++) {
    const p = [0, 1, 2].map((k) => corner(shape, shape.indices[f * 3 + k]));
    const values = [...faceNormal(p[0], p[1], p[2]), ...p.flat()];
    for (const [i, v] of values.entries()) out.writeFloatLE(v, 84 + f * 50 + i * 4);
  }
  return out;
}

export function stlAscii(shape = bracket()) {
  const lines = ['solid part'];
  for (let f = 0; f < shape.indices.length / 3; f++) {
    const p = [0, 1, 2].map((k) => corner(shape, shape.indices[f * 3 + k]));
    lines.push(`facet normal ${faceNormal(p[0], p[1], p[2]).join(' ')}`, ' outer loop');
    for (const v of p) lines.push(`  vertex ${v.join(' ')}`);
    lines.push(' endloop', 'endfacet');
  }
  lines.push('endsolid part', '');
  return Buffer.from(lines.join('\n'));
}

// ---- OBJ ---------------------------------------------------------------------------------

/** A textured box (its texture named by an absolute path of another machine) and a torus. */
export function sampleObj() {
  const crate = box(2, 2, 2);
  const ring = torus(1.6, 0.5, 48, 24);
  const lines = ['# generated', 'mtllib scene.mtl', 'o crate'];
  const put = (s, o, dx, dy) => {
    for (let i = 0; i < s.positions.length / 3; i++) {
      const [x, y, z] = corner(s, i);
      lines.push(`v ${x + dx} ${y + dy} ${z}`);
    }
    for (let i = 0; i < s.uvs.length / 2; i++) lines.push(`vt ${s.uvs[i * 2]} ${s.uvs[i * 2 + 1]}`);
    for (let i = 0; i < s.normals.length / 3; i++)
      lines.push(`vn ${s.normals[i * 3]} ${s.normals[i * 3 + 1]} ${s.normals[i * 3 + 2]}`);
    lines.push(`usemtl ${o}`);
  };
  put(crate, 'wood', 0, 0);
  for (let q = 0; q < crate.indices.length / 6; q++) {
    const f = [0, 1, 2, 5].map((k) => crate.indices[q * 6 + k] + 1);
    lines.push(`f ${f.map((i) => `${i}/${i}/${i}`).join(' ')}`);
  }
  lines.push('o ring');
  put(ring, 'red', 5.2, 2);
  const base = crate.positions.length / 3 + 1;
  for (let f = 0; f < ring.indices.length / 3; f++) {
    const v = [0, 1, 2].map((k) => ring.indices[f * 3 + k] + base);
    lines.push(`f ${v.map((i) => `${i}/${i}/${i}`).join(' ')}`);
  }
  const mtl = [
    'newmtl wood',
    'Kd 1 1 1',
    'map_Kd C:\\Users\\someone\\Desktop\\wood.png',
    'map_Bump missing bump.png',
    'newmtl red',
    'Kd 0.8 0.15 0.1',
    'Ks 0.5 0.5 0.5',
    'Ns 60',
    '',
  ].join('\n');
  return { 'scene.obj': Buffer.from(lines.join('\n')), 'scene.mtl': Buffer.from(mtl), 'wood.png': wood() };
}

// ---- PLY ---------------------------------------------------------------------------------

function rainbow(s, i) {
  const a = Math.atan2(s.positions[i * 3 + 1], s.positions[i * 3]);
  return [0, 2, 4].map((k) => Math.round(127 + 120 * Math.sin(a + k)));
}

export function plyAscii(shape = torus(1, 0.4, 48, 24)) {
  const n = shape.positions.length / 3;
  const lines = ['ply', 'format ascii 1.0', `element vertex ${n}`];
  for (const p of ['x', 'y', 'z']) lines.push(`property float ${p}`);
  for (const p of ['red', 'green', 'blue']) lines.push(`property uchar ${p}`);
  lines.push(`element face ${shape.indices.length / 3}`, 'property list uchar int vertex_indices', 'end_header');
  for (let i = 0; i < n; i++) lines.push([...corner(shape, i), ...rainbow(shape, i)].join(' '));
  for (let f = 0; f < shape.indices.length / 3; f++)
    lines.push(`3 ${shape.indices.slice(f * 3, f * 3 + 3).join(' ')}`);
  return Buffer.from(`${lines.join('\n')}\n`);
}

export function plyBinary(shape = torus(1, 0.4, 96, 48)) {
  const n = shape.positions.length / 3;
  const faces = shape.indices.length / 3;
  const head = [
    'ply',
    'format binary_little_endian 1.0',
    `element vertex ${n}`,
    ...['x', 'y', 'z'].map((p) => `property float ${p}`),
    ...['red', 'green', 'blue'].map((p) => `property uchar ${p}`),
    `element face ${faces}`,
    'property list uchar int vertex_indices',
    'end_header',
    '',
  ].join('\n');
  const body = Buffer.alloc(n * 15 + faces * 13);
  for (let i = 0; i < n; i++) {
    for (const [k, v] of corner(shape, i).entries()) body.writeFloatLE(v, i * 15 + k * 4);
    for (const [k, v] of rainbow(shape, i).entries()) body[i * 15 + 12 + k] = v;
  }
  for (let f = 0; f < faces; f++) {
    const o = n * 15 + f * 13;
    body[o] = 3;
    for (let k = 0; k < 3; k++) body.writeInt32LE(shape.indices[f * 3 + k], o + 1 + k * 4);
  }
  return Buffer.concat([ascii(head), body]);
}

/** A cloud of `n` Gaussian splats' centres (a spiral), as a splat PLY writes them. */
export function plySplats(n = 4000) {
  const props = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2'];
  const head = [
    'ply',
    'format binary_little_endian 1.0',
    `element vertex ${n}`,
    ...props.map((p) => `property float ${p}`),
    'end_header',
    '',
  ].join('\n');
  const body = Buffer.alloc(n * props.length * 4);
  for (let i = 0; i < n; i++) {
    const a = i * 0.05;
    const r = 0.2 + (i / n) * 1.5;
    const values = [r * Math.cos(a), (i / n) * 2, r * Math.sin(a), Math.sin(a) * 1.5, Math.cos(a) * 1.5, 1, 1, 0, 0, 0];
    for (const [k, v] of values.entries()) body.writeFloatLE(v, (i * props.length + k) * 4);
  }
  return Buffer.concat([ascii(head), body]);
}

// ---- FBX ---------------------------------------------------------------------------------

/** The sample scene as a tree of [name, properties, children]; arrays are { f64 } or { i32 }. */
function fbxTree(texture) {
  const crate = box(100, 100, 100);
  const uvIndex = crate.indices.map((i) => i);
  const polygons = crate.indices.map((v, i) => (i % 3 === 2 ? -v - 1 : v));
  const p = (...values) => ['P', values, []];
  const normals = crate.indices.flatMap((i) => [0, 1, 2].map((k) => crate.normals[i * 3 + k]));
  const objects = [
    [
      'Geometry',
      [{ l: 100 }, 'crate\0\x01Geometry', 'Mesh'],
      [
        ['Vertices', [{ f64: crate.positions }], []],
        ['PolygonVertexIndex', [{ i32: polygons }], []],
        ['GeometryVersion', [{ i: 124 }], []],
        [
          'LayerElementNormal',
          [{ i: 0 }],
          [
            ['Version', [{ i: 101 }], []],
            ['MappingInformationType', ['ByPolygonVertex'], []],
            ['ReferenceInformationType', ['Direct'], []],
            ['Normals', [{ f64: normals }], []],
          ],
        ],
        [
          'LayerElementUV',
          [{ i: 0 }],
          [
            ['Version', [{ i: 101 }], []],
            ['Name', ['map1'], []],
            ['MappingInformationType', ['ByPolygonVertex'], []],
            ['ReferenceInformationType', ['IndexToDirect'], []],
            ['UV', [{ f64: crate.uvs }], []],
            ['UVIndex', [{ i32: uvIndex }], []],
          ],
        ],
        [
          'LayerElementMaterial',
          [{ i: 0 }],
          [
            ['Version', [{ i: 101 }], []],
            ['MappingInformationType', ['AllSame'], []],
            ['ReferenceInformationType', ['IndexToDirect'], []],
            ['Materials', [{ i32: [0] }], []],
          ],
        ],
      ],
    ],
    [
      'Model',
      [{ l: 200 }, 'crate\0\x01Model', 'Mesh'],
      [
        ['Version', [{ i: 232 }], []],
        ['Properties70', [], [p('Lcl Rotation', 'Lcl Rotation', '', 'A', { d: 0 }, { d: 25 }, { d: 0 })]],
      ],
    ],
    [
      'Material',
      [{ l: 300 }, 'paint\0\x01Material', ''],
      [
        ['Version', [{ i: 102 }], []],
        ['ShadingModel', ['phong'], []],
        [
          'Properties70',
          [],
          [
            p('DiffuseColor', 'Color', '', 'A', { d: 0.9 }, { d: 0.9 }, { d: 0.9 }),
            p('Shininess', 'double', 'Number', '', { d: 30 }),
          ],
        ],
      ],
    ],
    [
      'NodeAttribute',
      [{ l: 600 }, 'cam\0\x01NodeAttribute', 'Camera'],
      [
        ['Properties70', [], [p('AspectWidth', 'double', 'Number', '', { d: 320 })]],
        ['TypeFlags', ['Camera'], []],
      ],
    ],
    ['Model', [{ l: 601 }, 'cam\0\x01Model', 'Camera'], [['Version', [{ i: 232 }], []]]],
    [
      'Texture',
      [{ l: 400 }, 'tex\0\x01Texture', ''],
      [
        ['FileName', ['C:\\elsewhere\\tiles.png'], []],
        ['RelativeFilename', ['..\\tiles.png'], []],
      ],
    ],
    [
      'Video',
      [{ l: 500 }, 'tex\0\x01Video', 'Clip'],
      [
        ['Filename', ['C:\\elsewhere\\tiles.png'], []],
        ['RelativeFilename', ['..\\tiles.png'], []],
        ...(texture ? [['Content', [{ raw: texture }], []]] : []),
      ],
    ],
  ];
  return [
    ['FBXHeaderExtension', [], [['FBXHeaderVersion', [{ i: 1003 }], []], ['FBXVersion', [{ i: 7400 }], []]]],
    [
      'GlobalSettings',
      [],
      [
        ['Version', [{ i: 1000 }], []],
        [
          'Properties70',
          [],
          [
            p('UpAxis', 'int', 'Integer', '', { i: 1 }),
            p('UnitScaleFactor', 'double', 'Number', '', { d: 1 }),
          ],
        ],
      ],
    ],
    ['Objects', [], objects],
    [
      'Connections',
      [],
      [
        ['C', ['OO', { l: 200 }, { l: 0 }], []],
        ['C', ['OO', { l: 100 }, { l: 200 }], []],
        ['C', ['OO', { l: 300 }, { l: 200 }], []],
        ['C', ['OO', { l: 601 }, { l: 0 }], []],
        ['C', ['OO', { l: 600 }, { l: 601 }], []],
        ['C', ['OP', { l: 400 }, { l: 300 }, 'DiffuseColor'], []],
        ['C', ['OO', { l: 500 }, { l: 400 }], []],
      ],
    ],
  ];
}

export function fbxBinary({ texture = tiles(), array } = {}) {
  const str = (s) => Buffer.concat([ascii('S'), u32(Buffer.byteLength(s, 'latin1')), ascii(s)]);
  const list = (code, bytes, length) => {
    const packed = deflateSync(bytes);
    return Buffer.concat([ascii(code), u32(length), u32(1), u32(packed.length), packed]);
  };
  const property = (v) => {
    if (typeof v === 'string') return str(v);
    if ('i' in v) {
      const b = Buffer.alloc(5);
      b.write('I');
      b.writeInt32LE(v.i, 1);
      return b;
    }
    if ('l' in v) return Buffer.concat([ascii('L'), u64(v.l)]);
    if ('d' in v) {
      const b = Buffer.alloc(9);
      b.write('D');
      b.writeDoubleLE(v.d, 1);
      return b;
    }
    if ('raw' in v) return Buffer.concat([ascii('R'), u32(v.raw.length), v.raw]);
    if ('f64' in v)
      return array ?? list('d', Buffer.from(new Float64Array(v.f64).buffer), v.f64.length);
    return list('i', Buffer.from(new Int32Array(v.i32).buffer), v.i32.length);
  };
  const record = ([name, properties, children], at) => {
    const props = Buffer.concat(properties.map(property));
    const parts = [];
    let pos = at + 13 + name.length + props.length;
    for (const c of children) {
      const b = record(c, pos);
      parts.push(b);
      pos += b.length;
    }
    if (children.length > 0) {
      parts.push(Buffer.alloc(13));
      pos += 13;
    }
    return Buffer.concat([
      u32(pos),
      u32(properties.length),
      u32(props.length),
      Buffer.from([name.length]),
      ascii(name),
      props,
      ...parts,
    ]);
  };
  const out = [ascii('Kaydara FBX Binary  \0'), Buffer.from([0x1a, 0x00]), u32(7400)];
  let at = 27;
  for (const node of fbxTree(texture)) {
    const b = record(node, at);
    out.push(b);
    at += b.length;
  }
  // The end record and a footer as long as the SDK's (FBXLoader reads up to 160 bytes early).
  out.push(Buffer.alloc(13), Buffer.alloc(200));
  return Buffer.concat(out);
}

export function fbxAscii() {
  const property = (v) => {
    if (typeof v === 'string') {
      const [name, kind] = v.split('\0\x01');
      return `"${kind ? `${kind}::${name}` : v}"`;
    }
    return String(v.i ?? v.l ?? v.d);
  };
  const lines = ['; FBX 7.4.0 project file', ''];
  const put = ([name, properties, children], depth) => {
    const tab = '\t'.repeat(depth);
    const list = properties.find((v) => typeof v === 'object' && ('f64' in v || 'i32' in v));
    if (list) {
      const values = list.f64 ?? list.i32;
      lines.push(`${tab}${name}: *${values.length} {`, `${tab}\ta: ${values.join(',')}`, `${tab}}`);
      return;
    }
    // As the SDK writes them: no space before a number.
    const values = properties.map((v, i) => (i > 0 && typeof v === 'string' ? ' ' : '') + property(v));
    const head = `${tab}${name}: ${values.join(',')}`;
    if (children.length === 0) {
      lines.push(head);
      return;
    }
    lines.push(`${head} {`);
    for (const c of children) put(c, depth + 1);
    lines.push(`${tab}}`);
  };
  for (const node of fbxTree(null)) put(node, 0);
  return Buffer.from(`${lines.join('\n')}\n`);
}

// ---- 3MF ---------------------------------------------------------------------------------

/** A ZIP of { name: Buffer }; `sizes` overrides the declared unpacked sizes. */
export function zip(files, sizes = {}) {
  const locals = [];
  const central = [];
  let at = 0;
  for (const [name, data] of Object.entries(files)) {
    const packed = deflateRawSync(data);
    const size = sizes[name] ?? data.length;
    const fixed = Buffer.concat([u16(0), u16(8), u16(0), u16(0), u32(crc32(data)), u32(packed.length), u32(size), u16(name.length), u16(0)]);
    const local = Buffer.concat([u32(0x04034b50), u16(20), fixed, ascii(name), packed]);
    central.push(
      Buffer.concat([u32(0x02014b50), u16(20), u16(20), fixed, u16(0), u16(0), u16(0), u32(0), u32(at), ascii(name)]),
    );
    locals.push(local);
    at += local.length;
  }
  const dir = Buffer.concat(central);
  return Buffer.concat([
    ...locals,
    dir,
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(central.length),
    u16(central.length),
    u32(dir.length),
    u32(at),
    u16(0),
  ]);
}

const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;

function xmlMesh(shape, paint = () => '') {
  const v = [];
  for (let i = 0; i < shape.positions.length / 3; i++) {
    const [x, y, z] = corner(shape, i);
    v.push(`<vertex x="${x}" y="${y}" z="${z}"/>`);
  }
  const t = [];
  for (let f = 0; f < shape.indices.length / 3; f++) {
    const [a, b, c] = shape.indices.slice(f * 3, f * 3 + 3);
    t.push(`<triangle v1="${a}" v2="${b}" v3="${c}"${paint(f)}/>`);
  }
  return `<mesh><vertices>${v.join('')}</vertices><triangles>${t.join('')}</triangles></mesh>`;
}

export function packModel(resources, build, unit = 'millimeter', extra = {}) {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="${unit}" xml:lang="en" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06">
 <!-- generated -->
 <metadata name="Title">a &amp; b</metadata>
 <resources>${resources}</resources><build>${build}</build></model>`;
  return zip({
    '[Content_Types].xml': Buffer.from('<?xml version="1.0"?><Types/>'),
    '_rels/.rels': Buffer.from(RELS),
    '3D/3dmodel.model': Buffer.from(xml),
    ...extra,
  });
}

/** A red and blue base, a textured box on it, and two copies of a ring from another part. */
export function sample3mf() {
  const base = box(80, 60, 6);
  const crate = box(20, 20, 20);
  const other = `<?xml version="1.0"?><model unit="millimeter"><resources><object id="1" type="model">${xmlMesh(torus(8, 3, 40, 20))}</object></resources><build/></model>`;
  const resources = `
<basematerials id="10"><base name="Red" displaycolor="#C0392BFF"/><base name="Blue" displaycolor="#2E6FD0"/></basematerials>
<m:texture2d id="20" path="/3D/Textures/tiles.png" contenttype="image/png"/>
<m:texture2dgroup id="21" texid="20"><m:tex2coord u="0" v="0"/><m:tex2coord u="1" v="0"/><m:tex2coord u="1" v="1"/><m:tex2coord u="0" v="1"/></m:texture2dgroup>
<object id="1" type="model" pid="10" pindex="0">${xmlMesh(base, (f) => (f % 4 < 2 ? '' : ' pid="10" p1="1"'))}</object>
<object id="2" type="model">${xmlMesh(crate, (f) => ` pid="21" ${f % 2 ? 'p1="0" p2="2" p3="3"' : 'p1="0" p2="1" p3="2"'}`)}</object>
<object id="3" type="model"><components><component objectid="1"/><component objectid="2" transform="1 0 0 0 1 0 0 0 1 30 20 6"/></components></object>`;
  const build = `<item objectid="3"/>
<item objectid="1" p:path="/3D/Objects/ring.model" transform="1 0 0 0 1 0 0 0 1 15 15 9"/>
<item objectid="1" p:path="/3D/Objects/ring.model" transform="1 0 0 0 1 0 0 0 1 65 45 9"/>`;
  return packModel(resources, build, 'millimeter', {
    '3D/Objects/ring.model': Buffer.from(other),
    '3D/Textures/tiles.png': tiles(),
  });
}

// ---- hostile -----------------------------------------------------------------------------

function tampered(change) {
  const g = new GltfBuilder();
  const material = g.material({ pbrMetallicRoughness: { baseColorFactor: [0.8, 0.5, 0.2, 1], metallicFactor: 0 } });
  const mesh = g.mesh(torus(1, 0.4, 32, 16), material);
  g.node({ mesh });
  change(g);
  return g.glb();
}

/** Each is a small file that asks for something a viewer must not do. */
export const hostile = {
  /** A third of the triangles point past the last vertex. */
  badIndices: () =>
    tampered((g) => {
      const s = torus(1, 0.4, 32, 16);
      const bad = s.indices.map((v, i) => (Math.floor(i / 3) % 3 === 0 ? v + 4_000_000_000 : v));
      g.json.meshes[0].primitives[0].indices = g.accessor(bad, 'SCALAR', 5125);
    }),
  /** Some positions are no numbers, some are astronomically far. */
  badPositions: () =>
    tampered((g) => {
      const s = torus(1, 0.4, 32, 16);
      const p = s.positions.map((v, i) => {
        const vertex = Math.floor(i / 3);
        if (vertex % 50 === 7) return Number.NaN;
        if (vertex % 50 === 9) return i % 3 === 0 ? 3e38 : Number.POSITIVE_INFINITY;
        return v;
      });
      g.json.meshes[0].primitives[0].attributes.POSITION = g.accessor(p, 'VEC3');
    }),
  /** Every position is NaN. */
  allNan: () =>
    tampered((g) => {
      const n = 33 * 17 * 3;
      g.json.meshes[0].primitives[0].attributes.POSITION = g.accessor(new Array(n).fill(Number.NaN), 'VEC3');
    }),
  /** An accessor of four billion vertices without data. */
  hugeAccessor: () =>
    tampered((g) => {
      g.json.accessors.push({ componentType: 5126, count: 4_000_000_000, type: 'VEC3' });
      g.json.meshes[0].primitives[0].attributes.POSITION = g.json.accessors.length - 1;
    }),
  /** An accessor past the end of its view. */
  outside: () =>
    tampered((g) => {
      g.json.accessors[0].byteOffset = 1_000_000;
    }),
  /** One mesh under 100,000 nodes: 100 million triangles a frame from 100 kB. */
  manyNodes: () =>
    tampered((g) => {
      for (let i = 0; i < 90_000; i++) g.node({ mesh: 0 });
    }),
  /** GPU instances beyond counting. */
  manyInstances: () =>
    tampered((g) => {
      g.json.extensionsUsed = ['EXT_mesh_gpu_instancing'];
      g.json.accessors.push({ componentType: 5126, count: 40_000_000, type: 'VEC3' });
      g.json.nodes[0].extensions = {
        EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: g.json.accessors.length - 1 } },
      };
    }),
  /** A node that is its own grandchild. */
  cycle: () =>
    tampered((g) => {
      const a = g.node({ children: [2] }, false);
      const b = g.node({ children: [a] }, false);
      g.json.nodes[0].children = [b];
    }),
  /** Ten thousand nodes, each inside the one before. */
  deep: () =>
    tampered((g) => {
      for (let i = 0; i < 10_000; i++) g.json.nodes.push({ children: [g.json.nodes.length + 1] });
      g.json.nodes.push({});
      g.json.scenes[0].nodes.push(1);
    }),
  /** Views that repeat the same bytes 200,000 times. */
  repeatedViews: () =>
    tampered((g) => {
      for (let i = 0; i < 200_000; i++) g.json.bufferViews.push({ buffer: 0, byteOffset: 0, byteLength: 20_000 });
    }),
  /** JSON nested too deep for a parser's stack. */
  deepJson: () => packGlb(`{"asset":{"version":"2.0"},"x":${'['.repeat(200_000)}${']'.repeat(200_000)}}`, null),
  truncated: () => sampleGlb().subarray(0, 5000),
  /** A texture whose PNG header says 30,000 by 30,000. */
  textureBomb: () =>
    tampered((g) => {
      const bomb = png(16, 16, () => [255, 0, 0], [30_000, 30_000]);
      const index = g.texture(g.image(bomb));
      g.json.materials[0].pbrMetallicRoughness.baseColorTexture = { index };
    }),
  /** 400 textures of 4096 by 4096. */
  textureFlood: () =>
    tampered((g) => {
      const one = png(16, 16, () => [0, 255, 0], [4096, 4096]);
      for (let i = 0; i < 400; i++) {
        const index = g.texture(g.image(one));
        const m = g.material({ pbrMetallicRoughness: { baseColorTexture: { index } } });
        g.node({ mesh: g.mesh(box(0.1, 0.1, 0.1), m), translation: [i * 0.2, 0, 0] });
      }
    }),
  dracoLies: () => dracoGlb({ faces: 900_000_000, points: 900_000_000 }),
  dracoGarbage: () => {
    const b = dracoGlb();
    return Buffer.concat([b.subarray(0, -2000), Buffer.alloc(2000, 0xff)]);
  },
  ktx2Huge: () => ktx2Glb(ktx2(64, [16384, 16384])),
  /** A million transparent full-size layers: 2 million triangles, trillions of pixels. */
  overdraw: () => {
    const g = new GltfBuilder();
    const n = 1000;
    const positions = [];
    const indices = [];
    for (let i = 0; i < n; i++) {
      const z = i / n;
      positions.push(-1, -1, z, 1, -1, z, 1, 1, z, -1, 1, z);
      indices.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    }
    const m = g.material({
      alphaMode: 'BLEND',
      doubleSided: true,
      pbrMetallicRoughness: { baseColorFactor: [1, 0.5, 0.2, 0.01], metallicFactor: 0 },
    });
    const mesh = g.mesh({ positions, normals: null, uvs: null, indices }, m);
    for (let i = 0; i < 1000; i++) g.node({ mesh });
    return g.glb();
  },
  stlCount: () => stlBinary(box(1, 1, 1), { count: 4_000_000_000 }),
  stlEndless: () => ascii('solid '.repeat(2_000_000)),
  stlSolid: () => stlBinary(bracket(), { header: 'solid but binary' }),
  plyCount: () =>
    ascii('ply\nformat ascii 1.0\nelement vertex 2000000000\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n'),
  plyEmpty: () => ascii('ply\nformat ascii 1.0\nelement vertex 2000000000\nend_header\n'),
  plyIndices: () => {
    const b = plyAscii(box(1, 1, 1)).toString();
    return ascii(b.replace(/^3 0 1 2$/mu, '3 0 1 2000000000'));
  },
  objIndices: () => ascii('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\nf 1 2 900\nf -9 -8 -7\n'),
  objNan: () => ascii('v nan 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1e39\nv 1 1 0\nf 1 2 3\nf 2 3 4\nf 2 3 5\n'),
  /** A compiler's object file. */
  objCoff: () => Buffer.concat([Buffer.from([0x64, 0x86, 0x05, 0x00]), Buffer.alloc(200), ascii('.text')]),
  /** 300 MB of zeros in an FBX array that says it holds four numbers. */
  fbxBomb: () => {
    const zeros = deflateSync(Buffer.alloc(300 * 1024 * 1024));
    return fbxBinary({ array: Buffer.concat([ascii('d'), u32(4), u32(1), u32(zeros.length), zeros]) });
  },
  fbxRecords: () => {
    const b = Buffer.from(fbxBinary());
    b.writeUInt32LE(3, 27);
    return b;
  },
  /** 300 MB of spaces in a 3MF part, declared as 10 bytes. */
  zipBomb: () => {
    const xml = Buffer.alloc(300 * 1024 * 1024, 0x20);
    return zip({ '_rels/.rels': Buffer.from(RELS), '3D/3dmodel.model': xml }, { '3D/3dmodel.model': 10 });
  },
  /** Forty levels of two components each: 2^40 triangles. */
  componentBomb: () => {
    let r = `<object id="1">${xmlMesh({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] })}</object>`;
    for (let i = 2; i <= 41; i++)
      r += `<object id="${i}"><components><component objectid="${i - 1}"/><component objectid="${i - 1}"/></components></object>`;
    return packModel(r, '<item objectid="41"/>');
  },
  componentCycle: () =>
    packModel(
      '<object id="1"><components><component objectid="2"/></components></object><object id="2"><components><component objectid="1"/></components></object>',
      '<item objectid="1"/>',
    ),
  xmlEntities: () =>
    zip({
      '_rels/.rels': Buffer.from(RELS),
      '3D/3dmodel.model': Buffer.from(
        `<?xml version="1.0"?><!DOCTYPE model [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;">]><model unit="&b;"/>`,
      ),
    }),
};

// ---- files -------------------------------------------------------------------------------

/** The scratch project's files, by path: one of each format, and hostile ones. */
export function modelFiles() {
  const files = {
    'README.md': '# 3D models\n\nA scratch project for the W5-04 checks.\n',
    'src/main.rs': 'fn main() {\n    println!("models");\n}\n',
    'models/ring.glb': sampleGlb(),
    'models/draco.glb': dracoGlb(),
    'models/meshopt.glb': meshoptGlb(),
    'models/ktx2.glb': ktx2Glb(),
    'models/skin.glb': skinnedGlb(),
    'models/bracket.stl': stlBinary(),
    'models/bracket-ascii.stl': stlAscii(),
    'models/ring.ply': plyBinary(),
    'models/splats.ply': plySplats(),
    'models/crate.fbx': fbxBinary(),
    'models/crate-ascii.fbx': fbxAscii(),
    'models/tiles.png': tiles(),
    'models/plate.3mf': sample3mf(),
    'models/big.glb': bigGlb(500_000),
    'cad/part.step': ascii("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((''),'2;1');\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n"),
    'cad/part.igs': ascii(`${'A STEP and IGES file open in FreeCAD.'.padEnd(72)}S      1\n`),
    'hostile/overdraw.glb': hostile.overdraw(),
    'hostile/bad-indices.glb': hostile.badIndices(),
    'hostile/bad-positions.glb': hostile.badPositions(),
    'hostile/texture-bomb.glb': hostile.textureBomb(),
    'hostile/many-nodes.glb': hostile.manyNodes(),
    'hostile/endless.stl': hostile.stlEndless(),
    'hostile/zip-bomb.3mf': hostile.zipBomb(),
    'hostile/fbx-bomb.fbx': hostile.fbxBomb(),
    'hostile/coff.obj': hostile.objCoff(),
  };
  for (const [name, data] of Object.entries(sampleGltf())) files[`models/${name}`] = data;
  for (const [name, data] of Object.entries(sampleObj())) files[`models/${name}`] = data;
  return files;
}

export function writeFiles(folder, files = modelFiles()) {
  for (const [rel, data] of Object.entries(files)) {
    const path = join(folder, ...rel.split('/'));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  }
  return Object.keys(files).length;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const folder = process.argv[2];
  if (!folder) {
    console.error('usage: node scripts/lib/model-fixtures.mjs <folder>');
    process.exit(2);
  }
  console.log(`model-fixtures: wrote ${writeFiles(folder)} files`);
}
