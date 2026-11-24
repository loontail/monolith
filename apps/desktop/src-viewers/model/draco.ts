// KHR_draco_mesh_compression (W5-04), decoded in the model's own worker by the bundled wasm
// (three's examples/jsm/libs/draco/gltf, Apache-2.0). three's DRACOLoader would make workers
// from blobs, which the page's policy forbids; this is its decode, with the counts checked
// before anything is allocated for them.

import { BufferAttribute, BufferGeometry, InterleavedBuffer, InterleavedBufferAttribute } from 'three';
import type { DracoDecoder } from './formats/gltf';
import { TRIANGLES_MAX, VERTICES_MAX, atMost, invalid } from './limits';

interface DracoMesh {
  ptr: number;
  num_faces(): number;
  num_points(): number;
}

interface DracoAttribute {
  ptr: number;
  num_components(): number;
}

interface Decoder {
  GetEncodedGeometryType(data: Int8Array): number;
  DecodeArrayToMesh(data: Int8Array, length: number, out: DracoMesh): { ok(): boolean };
  DecodeArrayToPointCloud(data: Int8Array, length: number, out: DracoMesh): { ok(): boolean };
  GetAttributeByUniqueId(mesh: DracoMesh, id: number): DracoAttribute;
  GetTrianglesUInt32Array(mesh: DracoMesh, bytes: number, ptr: number): boolean;
  GetAttributeDataArrayForAllPoints(
    mesh: DracoMesh,
    attribute: DracoAttribute,
    type: number,
    bytes: number,
    ptr: number,
  ): boolean;
}

export interface DracoModule {
  TRIANGULAR_MESH: number;
  POINT_CLOUD: number;
  DT_FLOAT32: number;
  DT_INT8: number;
  DT_INT16: number;
  DT_INT32: number;
  DT_UINT8: number;
  DT_UINT16: number;
  DT_UINT32: number;
  HEAPF32: Float32Array;
  Decoder: new () => Decoder;
  Mesh: new () => DracoMesh;
  PointCloud: new () => DracoMesh;
  _malloc(bytes: number): number;
  _free(ptr: number): void;
  destroy(x: unknown): void;
}

type Typed = Float32Array | Int8Array | Int16Array | Int32Array | Uint8Array | Uint16Array | Uint32Array;
type TypedClass = {
  new (length: number): Typed;
  new (buffer: ArrayBufferLike, offset: number, length: number): Typed;
  readonly BYTES_PER_ELEMENT: number;
};

const ARRAYS: Readonly<Record<string, [TypedClass, keyof DracoModule]>> = {
  Float32Array: [Float32Array as unknown as TypedClass, 'DT_FLOAT32'],
  Int8Array: [Int8Array as unknown as TypedClass, 'DT_INT8'],
  Int16Array: [Int16Array as unknown as TypedClass, 'DT_INT16'],
  Int32Array: [Int32Array as unknown as TypedClass, 'DT_INT32'],
  Uint8Array: [Uint8Array as unknown as TypedClass, 'DT_UINT8'],
  Uint16Array: [Uint16Array as unknown as TypedClass, 'DT_UINT16'],
  Uint32Array: [Uint32Array as unknown as TypedClass, 'DT_UINT32'],
};

function attributeOf(
  draco: DracoModule,
  decoder: Decoder,
  mesh: DracoMesh,
  attribute: DracoAttribute,
  type: string,
): BufferAttribute | InterleavedBufferAttribute {
  const [Class, dataType] = ARRAYS[type] ?? [];
  if (!Class || !dataType) throw invalid('a Draco attribute type');
  const points = mesh.num_points();
  const items = attribute.num_components();
  if (items < 1 || items > 16) throw invalid('Draco components');
  const bytes = points * items * Class.BYTES_PER_ELEMENT;
  const ptr = draco._malloc(bytes);
  if (!ptr && bytes > 0) throw invalid('Draco memory');
  try {
    const ok = decoder.GetAttributeDataArrayForAllPoints(
      mesh,
      attribute,
      draco[dataType] as number,
      bytes,
      ptr,
    );
    if (!ok) throw invalid('a Draco attribute');
    const from = new Class(draco.HEAPF32.buffer, ptr, points * items);
    // WebGL wants each vertex aligned to 4 bytes.
    const rowBytes = items * Class.BYTES_PER_ELEMENT;
    const row = (Math.ceil(rowBytes / 4) * 4) / Class.BYTES_PER_ELEMENT;
    if (row === items) return new BufferAttribute(from.slice(), items);
    const padded = new Class(points * row);
    for (let i = 0; i < points; i++)
      for (let k = 0; k < items; k++) padded[i * row + k] = from[i * items + k] ?? 0;
    return new InterleavedBufferAttribute(new InterleavedBuffer(padded, row), items, 0);
  } finally {
    draco._free(ptr);
  }
}

/** Decodes one primitive. Exported for the module's own checks. */
export function decodeDraco(
  draco: DracoModule,
  data: ArrayBuffer,
  ids: Record<string, number>,
  types: Record<string, string>,
): BufferGeometry {
  const decoder = new draco.Decoder();
  const bytes = new Int8Array(data);
  let mesh: DracoMesh | null = null;
  try {
    const kind = decoder.GetEncodedGeometryType(bytes);
    const triangles = kind === draco.TRIANGULAR_MESH;
    if (!triangles && kind !== draco.POINT_CLOUD) throw invalid('Draco data');
    mesh = triangles ? new draco.Mesh() : new draco.PointCloud();
    const status = triangles
      ? decoder.DecodeArrayToMesh(bytes, bytes.byteLength, mesh)
      : decoder.DecodeArrayToPointCloud(bytes, bytes.byteLength, mesh);
    if (!status.ok() || mesh.ptr === 0) throw invalid('Draco data');
    atMost('vertices', mesh.num_points(), VERTICES_MAX);
    const geometry = new BufferGeometry();
    for (const [name, id] of Object.entries(ids)) {
      const attribute = decoder.GetAttributeByUniqueId(mesh, id);
      if (!attribute || attribute.ptr === 0) throw invalid('a Draco attribute is missing');
      const made = attributeOf(draco, decoder, mesh, attribute, types[name] ?? '');
      if (name === 'color') made.normalized = types[name] !== 'Float32Array';
      geometry.setAttribute(name, made);
    }
    if (triangles) {
      const faces = mesh.num_faces();
      atMost('triangles', faces, TRIANGLES_MAX);
      const size = faces * 12;
      const ptr = draco._malloc(size);
      try {
        decoder.GetTrianglesUInt32Array(mesh, size, ptr);
        geometry.setIndex(
          new BufferAttribute(new Uint32Array(draco.HEAPF32.buffer, ptr, faces * 3).slice(), 1),
        );
      } finally {
        draco._free(ptr);
      }
    }
    return geometry;
  } finally {
    if (mesh) draco.destroy(mesh);
    draco.destroy(decoder);
  }
}

/** Starts the decoder from its wasm. */
export async function startDraco(wasmBinary: ArrayBuffer): Promise<{ draco: DracoModule }> {
  const { default: factory } = await import('three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js');
  // The module is thenable without being a promise: it stays inside an object.
  return new Promise((resolve, reject) => {
    try {
      factory({ wasmBinary, onModuleLoaded: (draco) => resolve({ draco }) });
    } catch (e) {
      reject(e instanceof Error ? e : invalid('Draco'));
    }
  });
}

async function bundled(): Promise<{ draco: DracoModule }> {
  const { default: url } = await import('three/examples/jsm/libs/draco/gltf/draco_decoder.wasm?url');
  return startDraco(await (await fetch(url)).arrayBuffer());
}

/** The decoder, its wasm loaded with the first compressed primitive. */
export class Draco implements DracoDecoder {
  readonly #start: () => Promise<{ draco: DracoModule }>;
  #module: Promise<{ draco: DracoModule }> | null = null;

  constructor(start: () => Promise<{ draco: DracoModule }> = bundled) {
    this.#start = start;
  }

  async decode(
    data: ArrayBuffer,
    ids: Record<string, number>,
    types: Record<string, string>,
  ): Promise<BufferGeometry> {
    this.#module ??= this.#start();
    return decodeDraco((await this.#module).draco, data, ids, types);
  }
}
