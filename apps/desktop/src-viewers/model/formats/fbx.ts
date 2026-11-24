// FBX (W5-04): ASCII 7.0 and later, binary 6400 and later, with three's FBXLoader. A walk over
// the binary records first: their ends must move forward and stay in the file, and the arrays
// they announce are summed against the caps (an array inflates under inflate.ts's caps too).

import type { Object3D } from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import {
  DEPTH_MAX,
  INFLATE_ALL_MAX,
  NODES_MAX,
  TEXT_MAX,
  VERTICES_MAX,
  atMost,
  invalid,
  over,
} from '../limits';
import type { Siblings } from '../refs';
import { ascii, decodeText, looksBinary } from '../sniff';
import type { TextureSet } from '../textures';
import { textureManager } from './mesh';

const MAGIC = 'Kaydara FBX Binary  \0';
const ARRAY_BYTES: Readonly<Record<string, number>> = { f: 4, i: 4, d: 8, l: 8, b: 1, c: 1 };
const SCALAR_BYTES: Readonly<Record<string, number>> = { C: 1, B: 1, Y: 2, I: 4, F: 4, D: 8, L: 8 };
const RECORDS_MAX = 2_000_000;

/** Walks a binary FBX's records; throws on anything that does not fit. */
export function checkBinaryFbx(bytes: Uint8Array): number {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 27) throw invalid('a short FBX');
  const version = v.getUint32(23, true);
  if (version < 6400) throw invalid(`FBX ${version}`);
  const wide = version >= 7500;
  const head = wide ? 25 : 13;
  let records = 0;
  let models = 0;
  let arrays = 0;
  const ends: number[] = [];
  let at = 27;
  const end = bytes.byteLength;
  const u = (o: number): number => {
    if (!wide) return v.getUint32(o, true);
    const n = v.getBigUint64(o, true);
    return n > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(n);
  };
  while (at + head <= end) {
    while (ends.length > 0 && at >= (ends[ends.length - 1] ?? 0)) ends.pop();
    const step = wide ? 8 : 4;
    const recordEnd = u(at);
    const properties = u(at + step);
    const listLength = u(at + step * 2);
    const nameLength = bytes[at + step * 3] ?? 0;
    // The end of a list: an empty record. At the top it ends the file's records.
    if (recordEnd === 0) {
      if (ends.length === 0) break;
      at += head;
      continue;
    }
    const start = at + head + nameLength;
    const limit = ends[ends.length - 1] ?? end;
    if (recordEnd <= at || recordEnd > limit || start + listLength > recordEnd)
      throw invalid('an FBX record out of place');
    records += 1;
    if (records > RECORDS_MAX) throw over('objects', records, RECORDS_MAX);
    if (ascii(bytes, at + head, at + head + nameLength) === 'Model') models += 1;
    atMost('objects', models, NODES_MAX);
    if (properties > listLength) throw invalid('FBX properties');
    let p = start;
    for (let i = 0; i < properties; i++) {
      const type = ascii(bytes, p, p + 1);
      p += 1;
      const scalar = SCALAR_BYTES[type];
      const item = ARRAY_BYTES[type];
      if (scalar) p += scalar;
      else if (type === 'S' || type === 'R') p += 4 + (p + 4 <= end ? v.getUint32(p, true) : end);
      else if (item) {
        if (p + 12 > end) throw invalid('an FBX array');
        const length = v.getUint32(p, true);
        const encoded = v.getUint32(p + 4, true);
        const packed = v.getUint32(p + 8, true);
        atMost('vertices', length, VERTICES_MAX * 3);
        arrays += length * item;
        if (arrays > INFLATE_ALL_MAX) throw over('bytes', arrays, INFLATE_ALL_MAX);
        p += 12 + (encoded === 0 ? length * item : packed);
      } else throw invalid('an FBX property');
      if (p > recordEnd) throw invalid('an FBX property out of place');
    }
    if (p < recordEnd) {
      ends.push(recordEnd);
      if (ends.length > DEPTH_MAX) throw over('depth', ends.length, DEPTH_MAX);
      at = p;
    } else at = recordEnd;
  }
  return version;
}

/** Metres per unit: FBX's scale factor is centimetres per unit. */
function unitOf(root: Object3D): number | null {
  const factor: unknown = root.userData.unitScaleFactor;
  return typeof factor === 'number' && factor > 0 && Number.isFinite(factor) ? factor / 100 : null;
}

export function loadFbx(
  bytes: Uint8Array,
  stem: string,
  siblings: Siblings,
  textures: TextureSet,
): { root: Object3D; metersPerUnit: number | null } {
  if (ascii(bytes, 0, MAGIC.length) === MAGIC) checkBinaryFbx(bytes);
  else {
    if (looksBinary(bytes)) throw invalid('no FBX header');
    atMost('bytes', bytes.byteLength, TEXT_MAX);
    const version = /FBXVersion:\s*(\d+)/u.exec(decodeText(bytes.subarray(0, 64 * 1024)));
    if (!version || Number(version[1]) < 7000) throw invalid('an ASCII FBX before 7.0');
  }

  // Images inside the file: FBXLoader makes a blob and loads its address; the bytes stay here
  // instead, and nothing is fetched.
  const inside = new Map<string, Promise<Uint8Array>>();
  const make = URL.createObjectURL.bind(URL);
  const shim = globalThis as { window?: unknown };
  const had = 'window' in shim;
  URL.createObjectURL = (blob: Blob) => {
    const url = `blob:inside/${inside.size}.${blob.type.split('/')[1] ?? 'bin'}`;
    inside.set(
      url,
      blob.arrayBuffer().then((b) => new Uint8Array(b)),
    );
    return url;
  };
  // FBXLoader gives a file's camera the window's proportions; the cameras are dropped.
  if (!had) shim.window = { innerWidth: 1, innerHeight: 1 };
  let root: Object3D;
  try {
    const folders = [`${stem}.fbm`, 'textures', ''];
    const manager = textureManager(textures, siblings, folders, (url) => inside.get(url));
    const buffer =
      bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? bytes.buffer
        : bytes.slice().buffer;
    root = new FBXLoader(manager).parse(buffer as ArrayBuffer, '');
  } finally {
    URL.createObjectURL = make;
    if (!had) delete shim.window;
  }
  return { root, metersPerUnit: unitOf(root) };
}
