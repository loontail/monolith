// The formats three reads into one geometry or one plain group: STL, PLY and OBJ with
// its MTL. Each is checked by its own counts first: what a header claims is compared with
// what the file can hold, before the loader allocates or loops for it.

import {
  BufferAttribute,
  Color,
  DoubleSide,
  Group,
  LineSegments,
  LineBasicMaterial,
  Mesh,
  MeshStandardMaterial,
  Points,
  PointsMaterial,
  SRGBColorSpace,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import { LoadingManager, type Loader } from 'three';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { MATERIALS_MAX, POINTS_MAX, TEXT_MAX, TRIANGLES_MAX, VERTICES_MAX, atMost, invalid } from '../limits';
import type { Siblings } from '../refs';
import { ascii, decodeText, looksBinary } from '../sniff';
import type { TextureSet } from '../textures';
import type { PlainTone } from '../tones';

/**
 * What a model without materials wears. Both sides: scans and CAD exports flip faces. Its colour is
 * the scene's (`--mesh`), which the viewer paints (`PlainTone`); one with colours of its own keeps
 * white, which tints them nothing.
 */
export function plain(vertexColors: boolean, flat = false): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    roughness: 0.65,
    metalness: 0.05,
    side: DoubleSide,
    vertexColors,
    flatShading: flat,
  });
  if (!vertexColors) material.userData.plain = 'mesh' satisfies PlainTone;
  return material;
}

export function pointsMaterial(vertexColors: boolean): PointsMaterial {
  const material = new PointsMaterial({ size: 2, sizeAttenuation: false, vertexColors });
  if (!vertexColors) material.userData.plain = 'line' satisfies PlainTone;
  return material;
}

/** The lines of a model that gave them no material: the scene's (`--mesh-line`). */
function lineMaterial(): LineBasicMaterial {
  const material = new LineBasicMaterial();
  material.userData.plain = 'line' satisfies PlainTone;
  return material;
}

// ---- STL ---------------------------------------------------------------------------------

/** How often `word` occurs, at word starts; stops counting above `cap`. */
function countWord(bytes: Uint8Array, word: string, cap: number): number {
  const codes = [...word].map((c) => c.charCodeAt(0));
  const first = codes[0] ?? 0;
  let found = 0;
  for (let i = bytes.indexOf(first); i >= 0 && found <= cap; i = bytes.indexOf(first, i + 1)) {
    const before = i === 0 ? 32 : (bytes[i - 1] ?? 32);
    if (before > 32) continue;
    if (codes.every((c, k) => bytes[i + k] === c)) found += 1;
  }
  return found;
}

export function loadStl(bytes: Uint8Array): Object3D {
  let data = bytes;
  const startsSolid = /^\s*solid/u.test(ascii(bytes, 0, 16));
  if (bytes.byteLength < 84 && !startsSolid) throw invalid('a short STL');
  const faces = bytes.byteLength >= 84 ? new DataView(bytes.buffer, bytes.byteOffset).getUint32(80, true) : 0;
  const holds = bytes.byteLength >= 84 ? Math.floor((bytes.byteLength - 84) / 50) : 0;
  // "solid" also starts many binary files; an ASCII one has no NULs.
  if (!startsSolid || looksBinary(bytes)) {
    if (faces > holds) throw invalid(`${faces} facets in room for ${holds}`);
    atMost('triangles', faces, TRIANGLES_MAX);
    // Exactly header and facets: STLLoader takes any other length that starts with "solid" as text.
    data = bytes.subarray(0, 84 + faces * 50);
  } else {
    atMost('bytes', bytes.byteLength, TEXT_MAX);
    const facets = countWord(bytes, 'facet', TRIANGLES_MAX);
    atMost('triangles', facets, TRIANGLES_MAX);
    if (facets === 0) throw invalid('an STL without facets');
    // STLLoader searches for each "solid … endsolid"; without ends that is quadratic.
    if (countWord(bytes, 'endsolid', 1) === 0) throw invalid('an STL without an end');
    atMost('objects', countWord(bytes, 'solid', 10_000), 10_000);
  }
  const buffer =
    data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? data.buffer : data.slice().buffer;
  const geometry = new STLLoader().parse(buffer as ArrayBuffer);
  geometry.clearGroups();
  // Facet normals are often zeros or wrong; the corners' order is the shape (check.ts computes).
  geometry.deleteAttribute('normal');
  return new Mesh(geometry, plain(geometry.hasAttribute('color')));
}

// ---- PLY ---------------------------------------------------------------------------------

const PLY_SIZE: Readonly<Record<string, number>> = {
  char: 1,
  uchar: 1,
  int8: 1,
  uint8: 1,
  short: 2,
  ushort: 2,
  int16: 2,
  uint16: 2,
  int: 4,
  uint: 4,
  int32: 4,
  uint32: 4,
  float: 4,
  float32: 4,
  double: 8,
  float64: 8,
};

interface PlyElement {
  name: string;
  count: number;
  /** The least bytes one takes: its values, or an empty list's count. */
  least: number;
  properties: string[];
}

export interface PlyHeader {
  format: string;
  elements: PlyElement[];
  length: number;
}

export function plyHeader(bytes: Uint8Array): PlyHeader {
  const head = ascii(bytes, 0, 64 * 1024);
  const end = /end_header(\r\n|\r|\n)/u.exec(head);
  if (!end) throw invalid('no end of the PLY header');
  const length = end.index + end[0].length;
  let format = '';
  const elements: PlyElement[] = [];
  for (const line of head.slice(0, end.index).split(/\r\n|\r|\n/u)) {
    const words = line.trim().split(/\s+/u);
    const [kind, a, b] = words;
    if (kind === 'format') format = a ?? '';
    else if (kind === 'element') {
      const count = Number(b);
      if (!Number.isInteger(count) || count < 0) throw invalid('a PLY element count');
      elements.push({ name: a ?? '', count, least: 0, properties: [] });
      if (elements.length > 64) throw invalid('PLY elements');
    } else if (kind === 'property') {
      const element = elements[elements.length - 1];
      if (!element) throw invalid('a PLY property without an element');
      if (element.properties.length >= 256) throw invalid('PLY properties');
      const isList = a === 'list';
      const size = PLY_SIZE[(isList ? b : a) ?? ''];
      if (!size || (isList && !PLY_SIZE[words[3] ?? ''])) throw invalid('a PLY property type');
      element.least += format === 'ascii' ? 2 : size;
      element.properties.push((isList ? words[4] : b) ?? '');
    }
  }
  if (!['ascii', 'binary_little_endian', 'binary_big_endian'].includes(format)) throw invalid('a PLY format');
  return { format, elements, length };
}

/** Throws unless the body can hold what the header counts. */
export function checkPly(bytes: Uint8Array): PlyHeader {
  const header = plyHeader(bytes);
  if (header.format === 'ascii') atMost('bytes', bytes.byteLength, TEXT_MAX);
  let need = 0;
  for (const e of header.elements) {
    if (e.count > 0 && e.least === 0) throw invalid('a PLY element without values');
    need += e.count * e.least;
  }
  // One byte of slack: the last ASCII value needs no separator.
  if (need > bytes.byteLength - header.length + 1) throw invalid('a PLY shorter than its header says');
  const of = (name: string) => header.elements.find((e) => e.name === name)?.count ?? 0;
  atMost('triangles', of('face'), TRIANGLES_MAX);
  atMost(of('face') > 0 ? 'vertices' : 'points', of('vertex'), of('face') > 0 ? VERTICES_MAX : POINTS_MAX);
  return header;
}

/** The first spherical harmonic, 1 / (2 √π): a Gaussian splat's base colour. */
const SH0 = 0.28209479177387814;

export function loadPly(bytes: Uint8Array): Object3D {
  const header = checkPly(bytes);
  const vertex = header.elements.find((e) => e.name === 'vertex');
  const splat = ['f_dc_0', 'f_dc_1', 'f_dc_2'].every((p) => vertex?.properties.includes(p));
  const loader = new PLYLoader();
  // Splats show as points in their base colour (experimental).
  if (splat) loader.setCustomPropertyNameMapping({ dc: ['f_dc_0', 'f_dc_1', 'f_dc_2'] });
  const buffer =
    bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : bytes.slice().buffer;
  const geometry: BufferGeometry = loader.parse(buffer as ArrayBuffer);
  if (splat) {
    const dc = geometry.getAttribute('dc');
    const colors = new Float32Array(dc.count * 3);
    const c = new Color();
    for (let i = 0; i < dc.count; i++) {
      c.setRGB(
        Math.min(1, Math.max(0, 0.5 + SH0 * dc.getX(i))),
        Math.min(1, Math.max(0, 0.5 + SH0 * dc.getY(i))),
        Math.min(1, Math.max(0, 0.5 + SH0 * dc.getZ(i))),
        SRGBColorSpace,
      );
      colors.set([c.r, c.g, c.b], i * 3);
    }
    geometry.deleteAttribute('dc');
    geometry.setAttribute('color', new BufferAttribute(colors, 3));
  }
  const colored = geometry.hasAttribute('color');
  if (!geometry.index) return new Points(geometry, pointsMaterial(colored));
  return new Mesh(geometry, plain(colored));
}

// ---- OBJ and MTL -------------------------------------------------------------------------

/** Triangles, points and lines an OBJ's lines make, and the MTL files it names. */
export function scanObj(bytes: Uint8Array): { triangles: number; vertices: number; libraries: string[] } {
  let triangles = 0;
  let vertices = 0;
  const libraries: string[] = [];
  for (let at = 0; at < bytes.length;) {
    let end = bytes.indexOf(10, at);
    if (end < 0) end = bytes.length;
    let i = at;
    while (i < end && (bytes[i] === 32 || bytes[i] === 9)) i++;
    const c = bytes[i];
    const next = bytes[i + 1] ?? 10;
    if (c === 0x66 && next <= 32) {
      // `f a b c d`: a fan of corners - 2 triangles.
      let corners = 0;
      let inside = false;
      for (let k = i + 1; k < end; k++) {
        const space = (bytes[k] ?? 32) <= 32;
        if (!space && !inside) corners++;
        inside = !space;
      }
      triangles += Math.max(0, corners - 2);
      if (triangles > TRIANGLES_MAX) return { triangles, vertices, libraries };
    } else if (c === 0x76 && next <= 32) {
      vertices += 1;
      if (vertices > VERTICES_MAX) return { triangles, vertices, libraries };
    } else if (c === 0x6d && ascii(bytes, i, i + 7) === 'mtllib ' && libraries.length < 8) {
      const name = decodeText(bytes.subarray(i + 7, Math.min(end, i + 7 + 1024))).trim();
      if (name) libraries.push(name);
    }
    at = end + 1;
  }
  return { triangles, vertices, libraries };
}

/** The textures loaders ask for by name: each request becomes a TextureSet entry. */
export function textureManager(
  textures: TextureSet,
  siblings: Siblings,
  folders: readonly string[],
  embedded?: (url: string) => Promise<Uint8Array> | undefined,
): LoadingManager {
  const manager = new LoadingManager();
  const handler = {
    path: '',
    setPath: () => handler,
    setCrossOrigin: () => handler,
    setPriority: () => handler,
    setCache: () => handler,
    load: (url: string) => {
      const inside = embedded?.(url);
      const name = inside ? (url.split('/').pop() ?? '') : url;
      return textures.later(name, () => inside ?? siblings.read(url, false, folders));
    },
  };
  manager.getHandler = () => handler as unknown as Loader;
  return manager;
}

const MTL_MAX = 16 * 1024 * 1024;

export async function loadObj(
  bytes: Uint8Array,
  siblings: Siblings,
  textures: TextureSet,
): Promise<Object3D> {
  atMost('bytes', bytes.byteLength, TEXT_MAX);
  const scan = scanObj(bytes);
  atMost('triangles', scan.triangles, TRIANGLES_MAX);
  atMost('vertices', scan.vertices, VERTICES_MAX);
  const loader = new OBJLoader();
  const manager = textureManager(textures, siblings, ['textures']);
  const libraries = new MTLLoader(manager);
  libraries.setMaterialOptions({ side: DoubleSide });
  let materials: ReturnType<MTLLoader['parse']> | null = null;
  for (const library of scan.libraries) {
    const mtl = await siblings.read(library, false);
    if (!mtl) continue;
    if (mtl.byteLength > MTL_MAX || looksBinary(mtl)) {
      siblings.note(looksBinary(mtl) ? 'damaged' : 'tooLarge', library);
      continue;
    }
    const made = libraries.parse(decodeText(mtl), '');
    if (materials) Object.assign(materials.materialsInfo, made.materialsInfo);
    else materials = made;
    atMost('materials', Object.keys(materials.materialsInfo).length, MATERIALS_MAX);
  }
  if (materials) loader.setMaterials(materials);
  const root = loader.parse(decodeText(bytes));
  const known = new Set(Object.keys(materials?.materialsInfo ?? {}));
  // A name no MTL defines wears ours instead of the loader's plain white.
  const dress = (o: Object3D, own: () => Material) => {
    const drawn = o as Mesh;
    const list = Array.isArray(drawn.material) ? drawn.material : [drawn.material];
    const dressed = list.map((m) => (known.has(m.name) ? m : own()));
    drawn.material = Array.isArray(drawn.material) ? dressed : (dressed[0] ?? own());
  };
  root.traverse((o) => {
    if (o instanceof Mesh) dress(o, () => plain(o.geometry.hasAttribute('color')));
    else if (o instanceof LineSegments) dress(o, lineMaterial);
    else if (o instanceof Points) dress(o, () => pointsMaterial(o.geometry.hasAttribute('color')));
  });
  const group = new Group();
  group.add(root);
  return group;
}
