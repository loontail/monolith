// glTF 2.0 and GLB (W5-04): three's GLTFLoader behind a check of the whole JSON. The check
// runs before anything is allocated: every index, every byte range and every count is the
// file's own claim, and a few hundred bytes can claim terabytes (accessors without data, a
// view repeated over one buffer, instances of instances).
//
// What GLTFLoader would fetch, it is given: the buffers (data: addresses and files beside
// the model), and the textures through TextureSet. Draco, meshopt and KTX2 are decoded in
// this worker by the bundled wasm. Animations, cameras and lights are left out.

import { CompressedTexture, LinearSRGBColorSpace, Texture, type Object3D, type BufferGeometry } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import {
  ALLOC_MAX,
  DEPTH_MAX,
  JSON_MAX,
  MATERIALS_MAX,
  NODES_MAX,
  OBJECTS_MAX,
  POINTS_MAX,
  TRIANGLES_MAX,
  VERTICES_MAX,
  atMost,
  invalid,
  over,
} from '../limits';
import type { Siblings } from '../refs';
import { decodeText } from '../sniff';
import type { TextureSet } from '../textures';

type Json = Record<string, unknown>;

export interface Gltf {
  json: Json;
  /** The GLB's binary chunk. */
  bin: Uint8Array | null;
}

function isObject(x: unknown): x is Json {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function list(json: Json, key: string, cap: number): Json[] {
  const x = json[key];
  if (x === undefined) return [];
  if (!Array.isArray(x)) throw invalid(`${key} is no list`);
  atMost('objects', x.length, cap);
  if (!x.every(isObject)) throw invalid(`${key} holds something else`);
  return x;
}

/** A whole number at least 0, `fallback` when absent. */
function count(x: unknown, what: string, fallback?: number): number {
  if (x === undefined && fallback !== undefined) return fallback;
  if (typeof x !== 'number' || !Number.isInteger(x) || x < 0 || x > Number.MAX_SAFE_INTEGER)
    throw invalid(`${what} is no count`);
  return x;
}

function index(x: unknown, length: number, what: string): number {
  const i = count(x, what);
  if (i >= length) throw invalid(`${what} ${i} of ${length}`);
  return i;
}

/** The JSON and the binary chunk. */
export function readGltf(bytes: Uint8Array): Gltf {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let text: string;
  let bin: Uint8Array | null = null;
  if (bytes.byteLength >= 12 && view.getUint32(0, true) === 0x46546c67) {
    if (view.getUint32(4, true) !== 2) throw invalid('glTF binary version');
    const end = Math.min(view.getUint32(8, true), bytes.byteLength);
    let at = 12;
    let jsonChunk: Uint8Array | null = null;
    while (at + 8 <= end) {
      const length = view.getUint32(at, true);
      const type = view.getUint32(at + 4, true);
      const to = at + 8 + length;
      if (to > end) throw invalid('a truncated GLB chunk');
      if (type === 0x4e4f534a && !jsonChunk) jsonChunk = bytes.subarray(at + 8, to);
      else if (type === 0x004e4942 && !bin) bin = bytes.subarray(at + 8, to);
      at = to;
    }
    if (!jsonChunk) throw invalid('a GLB without JSON');
    atMost('bytes', jsonChunk.byteLength, JSON_MAX);
    text = decodeText(jsonChunk);
  } else {
    atMost('bytes', bytes.byteLength, JSON_MAX);
    text = decodeText(bytes);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw invalid('glTF JSON');
  }
  if (!isObject(json) || !isObject(json.asset) || typeof json.asset.version !== 'string')
    throw invalid('no glTF asset');
  if (Number(json.asset.version.split('.')[0]) < 2) throw invalid('glTF 1.0');
  return { json, bin };
}

const ITEMS: Readonly<Record<string, number>> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};
const COMPONENT: Readonly<Record<number, number>> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const MESHOPT = ['EXT_meshopt_compression', 'KHR_meshopt_compression'];

function extension(def: Json, name: string): Json | null {
  return isObject(def.extensions) && isObject(def.extensions[name]) ? def.extensions[name] : null;
}

function meshoptOf(view: Json): Json | null {
  return MESHOPT.map((n) => extension(view, n)).find((e) => e !== null) ?? null;
}

/** Whether a buffer only stands for data meshopt compressed elsewhere (it has no bytes). */
function isFallback(buffer: Json): boolean {
  return MESHOPT.some((n) => extension(buffer, n)?.fallback === true);
}

/** What a frame of the model draws, by its own numbers. */
interface Load {
  triangles: number;
  points: number;
  objects: number;
}

/**
 * Checks and prepares the JSON in place: ranges, counts, the node tree; keeps the default
 * scene; drops animations, cameras, lights and morph targets.
 */
export function checkGltf({ json, bin }: Gltf): void {
  const buffers = list(json, 'buffers', 256);
  const views = list(json, 'bufferViews', 400_000);
  const accessors = list(json, 'accessors', 400_000);
  const meshes = list(json, 'meshes', NODES_MAX);
  const nodes = list(json, 'nodes', NODES_MAX);
  const materials = list(json, 'materials', Number.MAX_SAFE_INTEGER);
  atMost('materials', materials.length, MATERIALS_MAX);
  const textures = list(json, 'textures', MATERIALS_MAX * 4);
  const images = list(json, 'images', MATERIALS_MAX * 4);
  const skins = list(json, 'skins', 4096);
  const scenes = list(json, 'scenes', 10_000);

  // ---- bytes
  let held = 0;
  const sizes = buffers.map((b, i) => {
    const length = count(b.byteLength, 'buffer length');
    if (b.uri === undefined && i === 0 && bin && !isFallback(b)) {
      if (length > bin.byteLength) throw invalid('the GLB buffer is short');
    }
    if (!isFallback(b)) held += length;
    return length;
  });
  let sliced = 0;
  let allocated = 0;
  const viewSize = views.map((v) => {
    const buffer = index(v.buffer, buffers.length, 'buffer');
    const length = count(v.byteLength, 'view length');
    const offset = count(v.byteOffset, 'view offset', 0);
    if (offset + length > (sizes[buffer] ?? 0)) throw invalid('a view outside its buffer');
    const stride = count(v.byteStride, 'stride', 0);
    if (stride > 4096) throw invalid('a stride');
    const packed = meshoptOf(v);
    if (packed) {
      const from = index(packed.buffer, buffers.length, 'meshopt buffer');
      const bytes = count(packed.byteLength, 'meshopt length');
      if (count(packed.byteOffset, 'meshopt offset', 0) + bytes > (sizes[from] ?? 0))
        throw invalid('meshopt data outside its buffer');
      const out = count(packed.count, 'meshopt count') * count(packed.byteStride, 'meshopt stride');
      if (out !== length) throw invalid('meshopt sizes');
      allocated += out;
    } else {
      sliced += length;
    }
    return length;
  });
  // GLTFLoader copies each view it uses; views that overlap copy the same bytes again.
  if (sliced > Math.max(held * 4, 64 * 1024 * 1024)) throw over('bytes', sliced, held * 4);

  for (const a of accessors) {
    const n = count(a.count, 'accessor count');
    atMost('vertices', n, VERTICES_MAX * 3);
    const items = ITEMS[String(a.type)];
    const size = COMPONENT[Number(a.componentType)];
    if (!items || !size) throw invalid('an accessor type');
    const item = items * size;
    if (a.bufferView !== undefined) {
      const view = index(a.bufferView, views.length, 'view');
      const stride = count(views[view]?.byteStride, 'stride', 0) || item;
      const need = n === 0 ? 0 : count(a.byteOffset, 'accessor offset', 0) + stride * (n - 1) + item;
      if (need > (viewSize[view] ?? 0)) throw invalid('an accessor outside its view');
    }
    if (a.sparse !== undefined) {
      if (!isObject(a.sparse)) throw invalid('sparse');
      if (count(a.sparse.count, 'sparse count') > n) throw invalid('sparse count');
      for (const part of [a.sparse.indices, a.sparse.values]) {
        if (!isObject(part)) throw invalid('sparse');
        index(part.bufferView, views.length, 'view');
      }
    }
    // Zeros, or a copy for the sparse values. Draco's accessors have neither; they are never
    // allocated, and what the decoder makes is checked after it.
    if (a.bufferView === undefined || a.sparse !== undefined) allocated += n * item;
  }
  // Accessors without data may be Draco's (never allocated): only those a primitive reads
  // outside its Draco attributes count. Counting all of them is enough for a file's honest
  // sizes, since Draco's own decoded size is capped the same way.
  atMost('bytes', allocated, ALLOC_MAX);

  // ---- meshes
  const points = (p: Json): number => {
    const attributes = isObject(p.attributes) ? p.attributes : {};
    if (p.indices !== undefined)
      return count(accessors[index(p.indices, accessors.length, 'indices')]?.count, 'count');
    if (attributes.POSITION === undefined) return 0;
    return count(accessors[index(attributes.POSITION, accessors.length, 'POSITION')]?.count, 'count');
  };
  const load: Load[] = meshes.map((m) => {
    const total: Load = { triangles: 0, points: 0, objects: 0 };
    const primitives = list(m, 'primitives', OBJECTS_MAX);
    for (const p of primitives) {
      const attributes = isObject(p.attributes) ? p.attributes : {};
      for (const a of Object.values(attributes)) index(a, accessors.length, 'attribute');
      if (p.material !== undefined) index(p.material, materials.length, 'material');
      delete p.targets;
      const n = points(p);
      const mode = p.mode === undefined ? 4 : count(p.mode, 'mode');
      if (mode > 6) throw invalid('a draw mode');
      total.objects += 1;
      if (mode === 4) total.triangles += Math.floor(n / 3);
      else if (mode >= 5) total.triangles += Math.max(0, n - 2);
      else total.points += n;
    }
    delete m.weights;
    return total;
  });

  // ---- textures: the extension's image becomes the texture's own
  for (const t of textures) {
    for (const name of ['KHR_texture_basisu', 'EXT_texture_webp']) {
      const source = extension(t, name)?.source;
      if (source !== undefined) t.source = source;
    }
    delete t.extensions;
    if (t.source !== undefined) index(t.source, images.length, 'image');
  }
  for (const image of images) {
    if (image.bufferView !== undefined) index(image.bufferView, views.length, 'view');
    else if (image.uri !== undefined && typeof image.uri !== 'string') throw invalid('an image address');
  }

  // ---- nodes
  for (const node of nodes) {
    if (node.mesh !== undefined) index(node.mesh, meshes.length, 'mesh');
    if (node.skin !== undefined) index(node.skin, skins.length, 'skin');
    delete node.camera;
    delete node.weights;
    if (isObject(node.extensions)) delete node.extensions.KHR_lights_punctual;
  }
  for (const skin of skins) {
    const joints = skin.joints;
    if (!Array.isArray(joints)) throw invalid('a skin');
    atMost('objects', joints.length, 4096);
    for (const j of joints) index(j, nodes.length, 'joint');
    if (skin.inverseBindMatrices !== undefined) index(skin.inverseBindMatrices, accessors.length, 'matrices');
  }
  const children = nodes.map((node) => {
    if (node.children === undefined) return [];
    if (!Array.isArray(node.children)) throw invalid('children');
    return node.children.map((c) => index(c, nodes.length, 'child'));
  });
  const parents = new Uint8Array(nodes.length);
  for (const list of children) {
    for (const c of list) {
      if (parents[c]) throw invalid('a node with two parents');
      parents[c] = 1;
    }
  }
  if (scenes.length === 0) scenes.push({ nodes: nodes.map((_, i) => i).filter((i) => !parents[i]) });
  const scene = scenes[count(json.scene, 'scene', 0)] ?? scenes[0];
  if (!scene) throw invalid('no scene');
  const roots = scene.nodes === undefined ? [] : scene.nodes;
  if (!Array.isArray(roots)) throw invalid('a scene');
  const total: Load = { triangles: 0, points: 0, objects: 0 };
  const visited = new Uint8Array(nodes.length);
  const walk = roots.map((r) => [index(r, nodes.length, 'root'), 1] as [number, number]);
  for (let top = walk.pop(); top; top = walk.pop()) {
    const [at, depth] = top;
    // Each node once: a second visit is a cycle, or a node the scene lists twice.
    if (visited[at]) throw invalid('a node reached twice');
    visited[at] = 1;
    atMost('depth', depth, DEPTH_MAX);
    const node = nodes[at];
    if (!node) continue;
    if (node.mesh !== undefined) {
      const one = load[count(node.mesh, 'mesh')] ?? { triangles: 0, points: 0, objects: 0 };
      const times = instances(node, accessors);
      total.triangles += one.triangles * times;
      total.points += one.points * times;
      total.objects += one.objects;
      atMost('triangles', total.triangles, TRIANGLES_MAX);
      atMost('points', total.points, POINTS_MAX);
      atMost('objects', total.objects, OBJECTS_MAX);
    }
    for (const c of children[at] ?? []) walk.push([c, depth + 1]);
  }
  // A joint outside the scene's tree would be loaded by the skin alone.
  const loose = new Set<number>();
  for (const [i, skin] of skins.entries()) {
    if ((skin.joints as number[]).some((j) => !visited[j])) loose.add(i);
  }
  for (const node of nodes) if (loose.has(Number(node.skin))) delete node.skin;

  json.scenes = [scene];
  json.scene = 0;
  if (!scene.nodes) scene.nodes = [];
  delete json.animations;
  delete json.cameras;
  if (isObject(json.extensions)) delete json.extensions.KHR_lights_punctual;
}

/** How many times EXT_mesh_gpu_instancing draws a node's mesh. */
function instances(node: Json, accessors: Json[]): number {
  const ext = extension(node, 'EXT_mesh_gpu_instancing');
  if (!ext || !isObject(ext.attributes)) return 1;
  let most = 1;
  for (const a of Object.values(ext.attributes)) {
    most = Math.max(most, count(accessors[index(a, accessors.length, 'instance attribute')]?.count, 'count'));
  }
  return most;
}

/** Decodes one Draco primitive (draco.ts). */
export interface DracoDecoder {
  decode(
    data: ArrayBuffer,
    attributeIds: Record<string, number>,
    attributeTypes: Record<string, string>,
  ): Promise<BufferGeometry>;
}

export interface GltfContext {
  siblings: Siblings;
  textures: TextureSet;
  draco: DracoDecoder;
}

/** The buffers' bytes: the GLB's chunk, data: addresses, files beside the model. */
async function loadBuffers(gltf: Gltf, siblings: Siblings): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  for (const [i, b] of list(gltf.json, 'buffers', 256).entries()) {
    const length = count(b.byteLength, 'buffer length');
    let bytes: Uint8Array | null = null;
    if (typeof b.uri === 'string') bytes = await siblings.read(b.uri, true);
    else if (isFallback(b)) bytes = new Uint8Array(0);
    else if (i === 0) bytes = gltf.bin;
    if (!bytes) throw invalid('a buffer is missing');
    if (!isFallback(b) && bytes.byteLength < length) throw invalid('a buffer is short');
    out.push(bytes);
  }
  return out;
}

/** What GLTFLoader needs of a buffer: an ArrayBuffer, or at least its `slice`. */
function asBuffer(bytes: Uint8Array, whole: boolean): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength)
    return bytes.buffer as ArrayBuffer;
  if (whole) return bytes.slice().buffer;
  // Views are copied out of the file's one buffer, so it is not copied first.
  const { buffer, byteOffset, byteLength } = bytes;
  return {
    byteLength,
    slice: (from: number, to: number) => (buffer as ArrayBuffer).slice(byteOffset + from, byteOffset + to),
  } as unknown as ArrayBuffer;
}

/** The parts of GLTFLoader's parser this uses. */
interface Parser {
  json: Json;
  loadBuffer: (i: number) => Promise<ArrayBuffer>;
  getDependency: (type: string, i: number) => Promise<ArrayBuffer>;
}

const WRAP: Readonly<Record<number, number>> = { 33071: 1001, 33648: 1002, 10497: 1000 };
const FILTER: Readonly<Record<number, number>> = {
  9728: 1003,
  9729: 1006,
  9984: 1004,
  9985: 1007,
  9986: 1005,
  9987: 1008,
};

function sampler(texture: Texture, json: Json, def: Json): void {
  const samplers = Array.isArray(json.samplers) ? (json.samplers as unknown[]) : [];
  const s = isObject(samplers[Number(def.sampler)]) ? (samplers[Number(def.sampler)] as Json) : {};
  texture.magFilter = (FILTER[Number(s.magFilter)] ?? 1006) as typeof texture.magFilter;
  texture.minFilter = (FILTER[Number(s.minFilter)] ?? 1008) as typeof texture.minFilter;
  texture.wrapS = (WRAP[Number(s.wrapS)] ?? 1000) as typeof texture.wrapS;
  texture.wrapT = (WRAP[Number(s.wrapT)] ?? 1000) as typeof texture.wrapT;
  texture.generateMipmaps =
    !(texture instanceof CompressedTexture) && texture.minFilter !== 1003 && texture.minFilter !== 1006;
}

export async function loadGltf(bytes: Uint8Array, context: GltfContext): Promise<Object3D> {
  const gltf = readGltf(bytes);
  checkGltf(gltf);
  const { json } = gltf;
  const buffers = await loadBuffers(gltf, context.siblings);
  const meshopt = JSON.stringify(json.extensionsUsed ?? []).includes('meshopt');
  if (meshopt) await MeshoptDecoder.ready;

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  // GLTFLoader asks its Draco loader for one method; this one decodes here, not in workers
  // made from blobs (the page's policy allows none).
  const draco = {
    preload: () => draco,
    decodeDracoFile: (
      data: ArrayBuffer,
      done: (g: BufferGeometry) => void,
      ids: Record<string, number>,
      types: Record<string, string>,
      _space: typeof LinearSRGBColorSpace,
      fail: (e: unknown) => void,
    ) => context.draco.decode(data, ids, types).then(done, fail),
  };
  loader.setDRACOLoader(draco as unknown as Parameters<GLTFLoader['setDRACOLoader']>[0]);
  loader.register((p) => {
    const parser = p as unknown as Parser;
    parser.loadBuffer = (i) => {
      const b = buffers[i];
      return b ? Promise.resolve(asBuffer(b, meshopt)) : Promise.reject(invalid('a buffer'));
    };
    const cache = new Map<string, Promise<Texture | null>>();
    return {
      name: 'monolith',
      loadTexture(i: number) {
        const def = (json.textures as Json[])[i] ?? {};
        const key = `${String(def.source)}:${String(def.sampler)}`;
        let t = cache.get(key);
        if (!t) {
          t = gltfTexture(parser, def, context);
          cache.set(key, t);
        }
        return t as Promise<Texture>;
      },
    };
  });
  const result = await loader.parseAsync(json as unknown as ArrayBuffer, '');
  return result.scene;
}

async function gltfTexture(parser: Parser, def: Json, context: GltfContext): Promise<Texture | null> {
  const images = Array.isArray(parser.json.images) ? (parser.json.images as Json[]) : [];
  const image = images[Number(def.source)];
  const { siblings, textures } = context;
  let name = typeof image?.name === 'string' && image.name ? image.name : `image ${String(def.source)}`;
  let data: Uint8Array | null = null;
  if (image && image.bufferView !== undefined) {
    data = new Uint8Array(await parser.getDependency('bufferView', Number(image.bufferView)));
  } else if (image && typeof image.uri === 'string') {
    if (!/^data:/iu.test(image.uri)) name = image.uri;
    data = await siblings.read(image.uri, true);
  } else {
    siblings.note('missing', name);
  }
  const got = await textures.image(name, data, false, true);
  if (!got) {
    const failed = textures.failed();
    sampler(failed, parser.json, def);
    return failed;
  }
  const texture = 'isTexture' in got ? got : new Texture(got);
  texture.flipY = false;
  sampler(texture, parser.json, def);
  texture.needsUpdate = true;
  return texture;
}
