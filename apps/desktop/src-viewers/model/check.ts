// The check on a parsed model (W5-04), before it reaches the graphics card. Loaders trust
// their files: an index past the last vertex, a position that is no number, an attribute
// shorter than the positions, a transform of infinities. Here those are left out and counted,
// the bounds come from what is left, and the drawn counts are held against the caps with the
// geometry as it really is, whatever the file's header said.

import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  InstancedMesh,
  InterleavedBufferAttribute,
  Line,
  Matrix4,
  Mesh,
  Points,
  SkinnedMesh,
  Sphere,
  Texture,
  Vector3,
  type Material,
  type Object3D,
} from 'three';
import {
  COORD_MAX,
  DEPTH_MAX,
  MATERIALS_MAX,
  NODES_MAX,
  OBJECTS_MAX,
  POINTS_MAX,
  TRIANGLES_MAX,
  VERTICES_MAX,
  ModelError,
  atMost,
} from './limits';

type Attribute = BufferAttribute | InterleavedBufferAttribute;

const usable = (n: number): boolean => n >= -COORD_MAX && n <= COORD_MAX;

interface Checked {
  /** Triangles (or points, or line parts) left. */
  elements: number;
  dropped: number;
  vertices: number;
}

/** Item sizes an attribute may have; others are removed. */
const SIZES: Readonly<Record<string, readonly number[]>> = {
  normal: [3],
  uv: [2],
  uv1: [2],
  uv2: [2],
  uv3: [2],
  color: [3, 4],
  tangent: [4],
  skinIndex: [4],
  skinWeight: [4],
};

/**
 * Cleans one geometry in place and sets its bounds. `corners`: 3 for triangles, 1 for points,
 * 2 for line parts.
 */
export function checkGeometry(geometry: BufferGeometry, corners: 1 | 2 | 3): Checked {
  const none = { elements: 0, dropped: 0, vertices: 0 };
  const position = geometry.getAttribute('position') as Attribute | undefined;
  if (!position || position.itemSize < 3 || position.count === 0) return none;
  const count = position.count;
  atMost('vertices', count, VERTICES_MAX);

  // Morph targets are not shown (the model is still).
  geometry.morphAttributes = {};
  for (const [name, a] of Object.entries(geometry.attributes)) {
    if (name === 'position') continue;
    const sizes = SIZES[name];
    const attribute = a as Attribute;
    if (!sizes || !sizes.includes(attribute.itemSize) || attribute.count < count)
      geometry.deleteAttribute(name);
  }

  // Vertices whose position is no position.
  const box = new Box3();
  let bad: Uint8Array | null = null;
  let badCount = 0;
  const array = position instanceof BufferAttribute && !position.normalized ? position.array : null;
  const stride = array ? position.itemSize : 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    const x = array ? (array[i * stride] ?? Number.NaN) : position.getX(i);
    const y = array ? (array[i * stride + 1] ?? Number.NaN) : position.getY(i);
    const z = array ? (array[i * stride + 2] ?? Number.NaN) : position.getZ(i);
    if (!(usable(x) && usable(y) && usable(z))) {
      bad ??= new Uint8Array(count);
      bad[i] = 1;
      badCount += 1;
      // Never a NaN on the card, and none in three's own bounds.
      position.setXYZ(i, 0, 0, 0);
    }
  }

  const index = geometry.index;
  const total = index ? index.count : count;
  const whole = Math.floor(total / corners);
  const used = new Uint8Array(count);
  let dropped = 0;
  const corner = (k: number): number => (index ? index.getX(k) : k);
  const good = (e: number): boolean => {
    for (let c = 0; c < corners; c++) {
      const i = corner(e * corners + c);
      if (i >= count || (bad !== null && bad[i] === 1)) return false;
    }
    return true;
  };
  // Only a geometry that needs it gets a new index.
  let first = -1;
  if (index || bad) {
    for (let e = 0; e < whole; e++) {
      if (good(e)) continue;
      first = e;
      break;
    }
  }
  if (first >= 0) {
    const kept: number[] | Uint32Array = new Uint32Array(whole * corners);
    let at = 0;
    for (let e = 0; e < whole; e++) {
      if (e >= first && !good(e)) {
        dropped += 1;
        continue;
      }
      for (let c = 0; c < corners; c++) kept[at++] = corner(e * corners + c);
    }
    geometry.setIndex(new BufferAttribute(kept.slice(0, at), 1));
    // The groups counted the old triangles: one material then.
    if (geometry.groups.length > 1) {
      const materialIndex = geometry.groups[0]?.materialIndex ?? 0;
      geometry.clearGroups();
      geometry.addGroup(0, at, materialIndex);
    }
  }
  geometry.setDrawRange(0, Infinity);

  const now = geometry.index;
  const drawn = now ? now.count : whole * corners;
  for (let k = 0; k < drawn; k++) used[now ? now.getX(k) : k] = 1;
  for (let i = 0; i < count; i++) {
    if (used[i] === 0) continue;
    const p = [
      array ? (array[i * stride] ?? 0) : position.getX(i),
      array ? (array[i * stride + 1] ?? 0) : position.getY(i),
      array ? (array[i * stride + 2] ?? 0) : position.getZ(i),
    ];
    for (let a = 0; a < 3; a++) {
      const n = p[a] ?? 0;
      if (n < (min[a] ?? 0)) min[a] = n;
      if (n > (max[a] ?? 0)) max[a] = n;
    }
  }
  const elements = Math.floor(drawn / corners);
  if (elements > 0) {
    box.set(
      new Vector3(...(min as [number, number, number])),
      new Vector3(...(max as [number, number, number])),
    );
    geometry.boundingBox = box;
    geometry.boundingSphere = box.getBoundingSphere(new Sphere());
  }
  if (badCount > 0) position.needsUpdate = true;
  return { elements, dropped, vertices: count };
}

function materialsOf(o: Object3D): Material[] {
  const m = (o as Mesh).material as Material | Material[] | undefined;
  return Array.isArray(m) ? m : m ? [m] : [];
}

function finite(m: Matrix4): boolean {
  return m.elements.every((n) => usable(n));
}

export interface Summary {
  triangles: number;
  points: number;
  vertices: number;
  meshes: number;
  materials: number;
  textures: number;
  dropped: number;
  /** In the root's own space (the root has no transform yet). */
  box: Box3;
}

/** Cleans the whole model in place; throws a ModelError when there is nothing left or too much. */
export function checkModel(root: Object3D): Summary {
  // Depth and cycles first: three walks trees recursively.
  let nodes = 0;
  const walk: [Object3D, number][] = [[root, 0]];
  const all: Object3D[] = [];
  for (let top = walk.pop(); top; top = walk.pop()) {
    const [o, depth] = top;
    nodes += 1;
    atMost('objects', nodes, NODES_MAX);
    atMost('depth', depth, DEPTH_MAX);
    all.push(o);
    for (const c of o.children) walk.push([c, depth + 1]);
  }
  // Lights and cameras of the file: the viewer has its own.
  for (const o of all) {
    const parent = o.parent;
    if (parent && ('isLight' in o || 'isCamera' in o)) {
      for (const c of [...o.children]) parent.add(c);
      parent.remove(o);
    }
    // Shadows would render the model once more per light.
    o.castShadow = o.receiveShadow = false;
    o.animations = [];
  }
  root.updateMatrixWorld(true);

  const geometries = new Map<BufferGeometry, Checked>();
  const materials = new Set<Material>();
  const textures = new Set<Texture['source']>();
  const total: Summary = {
    triangles: 0,
    points: 0,
    vertices: 0,
    meshes: 0,
    materials: 0,
    textures: 0,
    dropped: 0,
    box: new Box3(),
  };
  const part = new Box3();
  const inverse = new Matrix4().copy(root.matrixWorld).invert();
  const gone: Object3D[] = [];
  for (const o of all) {
    const points = o instanceof Points;
    const line = o instanceof Line;
    if (!(o instanceof Mesh) && !points && !line) continue;
    const geometry = o.geometry as BufferGeometry;
    const segments = 'isLineSegments' in o;
    // A strip's corners are its points: only segments and triangles come in whole groups.
    const corners = points || (line && !segments) ? 1 : line ? 2 : 3;
    let checked = geometries.get(geometry);
    if (!checked) {
      checked = checkGeometry(geometry, corners);
      geometries.set(geometry, checked);
      total.vertices += checked.vertices;
      total.dropped += checked.dropped;
      atMost('vertices', total.vertices, VERTICES_MAX);
    }
    let copies = 1;
    if (o instanceof InstancedMesh) copies = instances(o);
    if (checked.elements === 0 || copies === 0 || !finite(o.matrixWorld)) {
      gone.push(o);
      continue;
    }
    total.meshes += 1;
    atMost('objects', total.meshes, OBJECTS_MAX);
    if (points || line) total.points += checked.elements * copies;
    else total.triangles += checked.elements * copies;
    atMost('triangles', total.triangles, TRIANGLES_MAX);
    atMost('points', total.points, POINTS_MAX);
    if (o instanceof Mesh) {
      o.morphTargetInfluences = undefined;
      if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals();
      if (o instanceof SkinnedMesh) skin(o);
    }
    for (const m of materialsOf(o)) {
      materials.add(m);
      for (const v of Object.values(m)) {
        if (v instanceof Texture && v.image) textures.add(v.source);
      }
    }
    atMost('materials', materials.size, MATERIALS_MAX);
    boundsOf(o, geometry, part);
    if (!part.isEmpty()) total.box.union(part.applyMatrix4(inverse));
  }
  // What has nothing to draw leaves the tree, its children stay.
  for (const o of gone) {
    const parent = o.parent;
    if (!parent) continue;
    if (o.children.length === 0) parent.remove(o);
    else {
      (o as Mesh).geometry = new BufferGeometry();
      o.frustumCulled = true;
    }
  }
  total.materials = materials.size;
  total.textures = textures.size;
  const { min, max } = total.box;
  if (total.box.isEmpty() || ![...min.toArray(), ...max.toArray()].every(usable))
    throw new ModelError('empty', 'nothing to draw');
  return total;
}

/** Instances with a usable matrix; the others collapse to nothing. */
function instances(o: InstancedMesh): number {
  const m = new Matrix4();
  const zero = new Matrix4().makeScale(0, 0, 0);
  let good = 0;
  for (let i = 0; i < o.count; i++) {
    o.getMatrixAt(i, m);
    if (finite(m)) good += 1;
    else o.setMatrixAt(i, zero);
  }
  return good === 0 ? 0 : o.count;
}

/** A skin whose bones are no numbers is left off: the mesh then shows as modelled. */
function skin(o: SkinnedMesh): void {
  const ok =
    o.skeleton &&
    o.skeleton.bones.every((b) => b && finite(b.matrixWorld)) &&
    o.skeleton.boneInverses.every(finite) &&
    o.geometry.hasAttribute('skinIndex') &&
    o.geometry.hasAttribute('skinWeight');
  if (ok) return;
  o.geometry.deleteAttribute('skinIndex');
  o.geometry.deleteAttribute('skinWeight');
  (o as unknown as { isSkinnedMesh: boolean }).isSkinnedMesh = false;
}

function boundsOf(o: Object3D, geometry: BufferGeometry, out: Box3): void {
  out.makeEmpty();
  if (o instanceof InstancedMesh || (o instanceof SkinnedMesh && o.isSkinnedMesh)) {
    o.computeBoundingBox();
    o.computeBoundingSphere();
    if (o.boundingBox) out.copy(o.boundingBox);
  } else if (geometry.boundingBox) out.copy(geometry.boundingBox);
  if (!out.isEmpty()) out.applyMatrix4(o.matrixWorld);
  if (![...out.min.toArray(), ...out.max.toArray()].every(usable)) out.makeEmpty();
}
