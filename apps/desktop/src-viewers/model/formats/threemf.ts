// 3MF (W5-04): our own reader over inflate.ts's capped ZIP. three's 3MFLoader needs the DOM's
// XML parser, which workers do not have, and inflates the whole package without a cap. This
// one walks the XML's tags once and writes numbers straight into typed arrays: no document,
// no entities beyond XML's five and the numeric ones, no DTD.
//
// Core specification: meshes, components, build items, units, base materials. Materials
// extension: colour groups and texture groups. Production extension: parts (`p:path`).

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  SRGBColorSpace,
  type Object3D,
} from 'three';
import {
  DEPTH_MAX,
  INFLATE_ONE_MAX,
  MATERIALS_MAX,
  OBJECTS_MAX,
  TRIANGLES_MAX,
  VERTICES_MAX,
  atMost,
  invalid,
  over,
} from '../limits';
import { Zip } from '../inflate';
import { decodeText } from '../sniff';
import type { TextureSet } from '../textures';
import { plain } from './mesh';

const UNITS: Readonly<Record<string, number>> = {
  micron: 1e-6,
  millimeter: 1e-3,
  centimeter: 1e-2,
  inch: 0.0254,
  foot: 0.3048,
  meter: 1,
};

// ---- XML ---------------------------------------------------------------------------------

const ENTITY: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function unescape(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,4});/giu, (all, name: string) => {
    if (name.startsWith('#')) {
      const n = /^#x/iu.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }
    return ENTITY[name.toLowerCase()] ?? all;
  });
}

/** One start tag: its local name, and its attributes as text (read on demand). */
class Tag {
  name = '';
  #text = '';
  closed = false;

  set(name: string, text: string, closed: boolean): void {
    this.name = name;
    this.#text = text;
    this.closed = closed;
  }

  /** An attribute by its local name, with any prefix. */
  get(name: string): string | null {
    const t = this.#text;
    for (let at = t.indexOf(name); at >= 0; at = t.indexOf(name, at + 1)) {
      const before = t[at - 1];
      if (before !== undefined && before !== ':' && before > ' ') continue;
      let i = at + name.length;
      while (i < t.length && (t[i] ?? '') <= ' ') i++;
      if (t[i] !== '=') continue;
      i++;
      while (i < t.length && (t[i] ?? '') <= ' ') i++;
      const quote = t[i];
      if (quote !== '"' && quote !== "'") continue;
      const end = t.indexOf(quote, i + 1);
      return end < 0 ? null : unescape(t.slice(i + 1, end));
    }
    return null;
  }

  number(name: string): number {
    const s = this.get(name);
    return s === null ? Number.NaN : Number(s);
  }

  /** A whole number at least 0, or -1. */
  id(name: string): number {
    const n = this.number(name);
    return Number.isInteger(n) && n >= 0 && n <= 0xffffffff ? n : -1;
  }
}

function localName(name: string): string {
  const colon = name.indexOf(':');
  return colon < 0 ? name : name.slice(colon + 1);
}

/** Calls `open` and `close` for each tag, in order; comments, text and declarations are skipped. */
export function walkXml(xml: string, open: (tag: Tag) => void, close: (name: string) => void): void {
  const tag = new Tag();
  let depth = 0;
  for (let at = xml.indexOf('<'); at >= 0; at = xml.indexOf('<', at)) {
    const c = xml[at + 1];
    if (c === '?') {
      const end = xml.indexOf('?>', at);
      if (end < 0) throw invalid('XML');
      at = end + 2;
    } else if (c === '!') {
      const comment = xml.startsWith('<!--', at);
      const cdata = xml.startsWith('<![CDATA[', at);
      // A DTD could define entities and is in no 3MF.
      if (!comment && !cdata) throw invalid('an XML declaration');
      const end = xml.indexOf(comment ? '-->' : ']]>', at);
      if (end < 0) throw invalid('XML');
      at = end + 3;
    } else {
      // A `>` inside a quoted value does not end the tag.
      let end = at + 1;
      let quote = '';
      for (; end < xml.length; end++) {
        const ch = xml[end] ?? '';
        if (quote) {
          if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '>') break;
      }
      if (end >= xml.length) throw invalid('XML');
      if (c === '/') {
        depth -= 1;
        close(localName(xml.slice(at + 2, end).trim()));
      } else {
        const self = xml[end - 1] === '/';
        const body = xml.slice(at + 1, self ? end - 1 : end);
        let n = 0;
        while (n < body.length && (body[n] ?? ' ') > ' ') n++;
        tag.set(localName(body.slice(0, n)), body.slice(n), self);
        depth += 1;
        if (depth > 64) throw over('depth', depth, 64);
        open(tag);
        if (self) {
          depth -= 1;
          close(tag.name);
        }
      }
      at = end + 1;
    }
  }
}

// ---- the package -------------------------------------------------------------------------

/** A list of numbers that grows (a mesh's count is known only at its end). */
class Numbers {
  length = 0;
  #data: Float64Array;

  constructor() {
    this.#data = new Float64Array(1024);
  }

  push(n: number): void {
    if (this.length === this.#data.length) {
      const more = new Float64Array(this.#data.length * 2);
      more.set(this.#data);
      this.#data = more;
    }
    this.#data[this.length++] = n;
  }

  at(i: number): number {
    return i < this.length ? (this.#data[i] ?? Number.NaN) : Number.NaN;
  }
}

type Resource =
  | { kind: 'colors'; colors: Color[] }
  | { kind: 'uvs'; texture: string; uvs: Numbers }
  | { kind: 'texture'; path: string };

interface Component {
  key: string;
  transform: Matrix4;
}

interface ObjectDef {
  part: string;
  vertices: Numbers;
  /** v1 v2 v3, then pid and p1 p2 p3 (-1 where absent), per triangle. */
  triangles: Numbers;
  components: Component[];
  pid: number;
  pindex: number;
}

const TRI = 7;

interface Part {
  unit: number;
  objects: Map<string, ObjectDef>;
  resources: Map<string, Resource>;
  items: Component[];
}

function matrix(text: string | null): Matrix4 {
  const m = new Matrix4();
  if (!text) return m;
  const n = text.trim().split(/\s+/u).map(Number);
  if (n.length !== 12 || !n.every(Number.isFinite)) throw invalid('a 3MF transform');
  const [a = 1, b = 0, c = 0, d = 0, e = 1, f = 0, g = 0, h = 0, i = 1, x = 0, y = 0, z = 0] = n;
  return m.set(a, d, g, x, b, e, h, y, c, f, i, z, 0, 0, 0, 1);
}

function color(text: string | null): Color {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/iu.exec(text ?? '');
  const c = new Color(0.7, 0.7, 0.7);
  if (m?.[1]) c.setHex(Number.parseInt(m[1], 16), SRGBColorSpace);
  return c;
}

/** `/3D/a.model` as the package's key; a path in the same part's terms. */
function partKey(path: string | null, part: string): string {
  return path ? Zip.key(path) : part;
}

function parsePart(xml: string, part: string): Part {
  const out: Part = { unit: UNITS.millimeter ?? 1e-3, objects: new Map(), resources: new Map(), items: [] };
  let object: ObjectDef | null = null;
  let resource: Resource | null = null;
  let root = true;
  let triangles = 0;
  let vertices = 0;
  walkXml(
    xml,
    (tag) => {
      if (root) {
        if (tag.name !== 'model') throw invalid('no 3MF model');
        root = false;
        out.unit = UNITS[tag.get('unit') ?? 'millimeter'] ?? 1e-3;
        return;
      }
      switch (tag.name) {
        case 'object': {
          const def: ObjectDef = {
            part,
            vertices: new Numbers(),
            triangles: new Numbers(),
            components: [],
            pid: tag.id('pid'),
            pindex: tag.id('pindex'),
          };
          out.objects.set(`${part}#${tag.id('id')}`, def);
          atMost('objects', out.objects.size, OBJECTS_MAX);
          object = def;
          return;
        }
        case 'vertex':
          if (!object) return;
          vertices += 1;
          if (vertices > VERTICES_MAX) throw over('vertices', vertices, VERTICES_MAX);
          object.vertices.push(tag.number('x'));
          object.vertices.push(tag.number('y'));
          object.vertices.push(tag.number('z'));
          return;
        case 'triangle': {
          if (!object) return;
          triangles += 1;
          if (triangles > TRIANGLES_MAX) throw over('triangles', triangles, TRIANGLES_MAX);
          const t = object.triangles;
          t.push(tag.id('v1'));
          t.push(tag.id('v2'));
          t.push(tag.id('v3'));
          const p1 = tag.id('p1');
          const p2 = tag.id('p2');
          const p3 = tag.id('p3');
          t.push(tag.id('pid'));
          t.push(p1);
          t.push(p2 < 0 ? p1 : p2);
          t.push(p3 < 0 ? p1 : p3);
          return;
        }
        case 'component':
          object?.components.push({
            key: `${partKey(tag.get('path'), part)}#${tag.id('objectid')}`,
            transform: matrix(tag.get('transform')),
          });
          return;
        case 'item':
          out.items.push({
            key: `${partKey(tag.get('path'), part)}#${tag.id('objectid')}`,
            transform: matrix(tag.get('transform')),
          });
          atMost('objects', out.items.length, OBJECTS_MAX);
          return;
        case 'basematerials':
        case 'colorgroup':
          resource = { kind: 'colors', colors: [] };
          out.resources.set(`${part}#${tag.id('id')}`, resource);
          return;
        case 'base':
        case 'color':
          if (resource?.kind === 'colors') {
            resource.colors.push(color(tag.get(tag.name === 'base' ? 'displaycolor' : 'color')));
            atMost('materials', resource.colors.length, MATERIALS_MAX * 16);
          }
          return;
        case 'texture2d':
          out.resources.set(`${part}#${tag.id('id')}`, { kind: 'texture', path: tag.get('path') ?? '' });
          return;
        case 'texture2dgroup':
          resource = { kind: 'uvs', texture: `${part}#${tag.id('texid')}`, uvs: new Numbers() };
          out.resources.set(`${part}#${tag.id('id')}`, resource);
          return;
        case 'tex2coord':
          if (resource?.kind === 'uvs') {
            resource.uvs.push(tag.number('u'));
            resource.uvs.push(tag.number('v'));
            atMost('vertices', resource.uvs.length / 2, VERTICES_MAX);
          }
          return;
        default:
          return;
      }
    },
    (name) => {
      if (name === 'object') object = null;
      else if (name === 'basematerials' || name === 'colorgroup' || name === 'texture2dgroup')
        resource = null;
    },
  );
  if (root) throw invalid('no 3MF model');
  return out;
}

/** The 3D model part the package's relationships name. */
function rootPart(zip: Zip): string {
  const rels = zip.read('_rels/.rels', 1024 * 1024);
  let found = '';
  if (rels) {
    walkXml(
      decodeText(rels),
      (tag) => {
        if (tag.name !== 'Relationship' || found) return;
        const type = tag.get('Type') ?? '';
        if (type.endsWith('/3dmodel') || type.includes('/3dmanufacturing/')) {
          const target = tag.get('Target');
          if (target && type.endsWith('/3dmodel')) found = Zip.key(target);
        }
      },
      () => {},
    );
  }
  const part = found && zip.has(found) ? found : (zip.names('.model')[0] ?? '');
  if (!part) throw invalid('no model in the 3MF package');
  return part;
}

class Builder {
  readonly #zip: Zip;
  readonly #textures: TextureSet;
  readonly #parts = new Map<string, Part>();
  readonly #cost = new Map<string, { triangles: number; objects: number }>();
  readonly #built = new Map<string, Mesh>();
  readonly #images = new Map<string, MeshStandardMaterial>();

  constructor(zip: Zip, textures: TextureSet) {
    this.#zip = zip;
    this.#textures = textures;
  }

  part(name: string): Part {
    let part = this.#parts.get(name);
    if (!part) {
      atMost('objects', this.#parts.size, 4096);
      const bytes = this.#zip.read(name, INFLATE_ONE_MAX);
      if (!bytes) throw invalid('a 3MF part is missing');
      part = parsePart(decodeText(bytes), name);
      this.#parts.set(name, part);
    }
    return part;
  }

  #object(key: string): ObjectDef {
    const found = this.part(key.slice(0, key.lastIndexOf('#'))).objects.get(key);
    if (!found) throw invalid('a 3MF object is missing');
    return found;
  }

  /**
   * What an object draws with everything inside it, computed once per object, so components
   * of components of components cost nothing to count; a cycle is refused.
   */
  cost(key: string, above: Set<string> = new Set()): { triangles: number; objects: number } {
    const known = this.#cost.get(key);
    if (known) return known;
    if (above.has(key)) throw invalid('a 3MF object inside itself');
    if (above.size >= DEPTH_MAX) throw over('depth', above.size, DEPTH_MAX);
    above.add(key);
    const o = this.#object(key);
    const total = { triangles: o.triangles.length / TRI, objects: o.triangles.length > 0 ? 1 : 0 };
    for (const c of o.components) {
      const one = this.cost(c.key, above);
      total.triangles += one.triangles;
      // An empty object still costs its node.
      total.objects += Math.max(1, one.objects);
    }
    above.delete(key);
    this.#cost.set(key, total);
    return total;
  }

  build(key: string, transform: Matrix4): Object3D {
    const o = this.#object(key);
    const group = new Group();
    group.applyMatrix4(transform);
    if (o.triangles.length > 0) group.add(this.#mesh(key, o));
    for (const c of o.components) group.add(this.build(c.key, c.transform));
    return group;
  }

  #mesh(key: string, o: ObjectDef): Mesh {
    const made = this.#built.get(key) ?? this.#geometry(o);
    if (!this.#built.has(key)) {
      this.#built.set(key, made);
      return made;
    }
    return new Mesh(made.geometry, made.material);
  }

  #resource(part: string, id: number): Resource | undefined {
    return id < 0 ? undefined : this.part(part).resources.get(`${part}#${id}`);
  }

  #geometry(o: ObjectDef): Mesh {
    const n = o.triangles.length / TRI;
    const v = o.vertices;
    const geometry = new BufferGeometry();
    let painted = o.pid >= 0;
    for (let i = 0; i < n && !painted; i++) painted = o.triangles.at(i * TRI + 3) >= 0;
    if (!painted) {
      const position = new Float32Array(v.length);
      for (let i = 0; i < v.length; i++) position[i] = v.at(i);
      const index = new Uint32Array(n * 3);
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < 3; k++) index[i * 3 + k] = corner(o.triangles.at(i * TRI + k));
      }
      geometry.setAttribute('position', new BufferAttribute(position, 3));
      geometry.setIndex(new BufferAttribute(index, 1));
      return new Mesh(geometry, plain(false, true));
    }
    // Colours and texture coordinates belong to corners, so corners are not shared; triangles
    // are grouped by their texture.
    const paints = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const pid = o.triangles.at(i * TRI + 3);
      const r = this.#resource(o.part, pid >= 0 ? pid : o.pid);
      const texture = r?.kind === 'uvs' ? r.texture : '';
      const list = paints.get(texture);
      if (list) list.push(i);
      else paints.set(texture, [i]);
    }
    const position = new Float32Array(n * 9);
    const colors = new Float32Array(n * 9).fill(1);
    const uvs = new Float32Array(n * 6);
    const materials: MeshStandardMaterial[] = [];
    const base = new Color(0.43, 0.46, 0.5);
    let at = 0;
    for (const [texture, list] of paints) {
      geometry.addGroup(at * 3, list.length * 3, materials.length);
      materials.push(this.#material(texture));
      for (const i of list) {
        const pid = o.triangles.at(i * TRI + 3);
        const r = this.#resource(o.part, pid >= 0 ? pid : o.pid);
        for (let k = 0; k < 3; k++) {
          const vertex = o.triangles.at(i * TRI + k);
          for (let a = 0; a < 3; a++)
            position[at * 9 + k * 3 + a] = vertex < 0 ? Number.NaN : v.at(vertex * 3 + a);
          const p = o.triangles.at(i * TRI + 4 + k);
          const pick = p >= 0 ? p : Math.max(0, o.pindex);
          if (r?.kind === 'uvs') {
            uvs[at * 6 + k * 2] = r.uvs.at(pick * 2);
            uvs[at * 6 + k * 2 + 1] = r.uvs.at(pick * 2 + 1);
          } else {
            const c = (r?.kind === 'colors' ? r.colors[pick] : undefined) ?? base;
            colors.set([c.r, c.g, c.b], at * 9 + k * 3);
          }
        }
        at += 1;
      }
    }
    geometry.setAttribute('position', new BufferAttribute(position, 3));
    geometry.setAttribute('color', new BufferAttribute(colors, 3));
    if (paints.size > 1 || !paints.has('')) geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
    return new Mesh(geometry, materials);
  }

  #material(texture: string): MeshStandardMaterial {
    const known = this.#images.get(texture);
    if (known) return known;
    const m = plain(true, true);
    const part = texture.slice(0, texture.lastIndexOf('#'));
    const r = texture ? this.part(part).resources.get(texture) : undefined;
    if (r?.kind === 'texture') {
      m.side = DoubleSide;
      m.map = this.#textures.later(r.path, () => Promise.resolve(this.#zip.read(r.path, 64 * 1024 * 1024)));
      m.map.colorSpace = SRGBColorSpace;
    }
    this.#images.set(texture, m);
    return m;
  }
}

/** A corner's vertex; one past any list when the file names none (the check drops it). */
function corner(i: number): number {
  return i >= 0 ? i : 0xffffffff;
}

export function load3mf(bytes: Uint8Array, textures: TextureSet): { root: Object3D; metersPerUnit: number } {
  const zip = new Zip(bytes);
  const name = rootPart(zip);
  const builder = new Builder(zip, textures);
  const part = builder.part(name);
  // A package without build items shows its objects.
  const items =
    part.items.length > 0
      ? part.items
      : [...part.objects.keys()].map((key) => ({ key, transform: new Matrix4() }));
  const total = { triangles: 0, objects: 0 };
  for (const item of items) {
    const one = builder.cost(item.key);
    total.triangles += one.triangles;
    total.objects += Math.max(1, one.objects);
    atMost('triangles', total.triangles, TRIANGLES_MAX);
    atMost('objects', total.objects, OBJECTS_MAX);
  }
  const root = new Group();
  for (const item of items) root.add(builder.build(item.key, item.transform));
  return { root, metersPerUnit: part.unit };
}
