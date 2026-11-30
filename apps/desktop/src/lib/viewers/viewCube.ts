// The 3D viewer's orientation cube, as plain numbers: which faces of a cube the camera sees, where
// each lies on the screen, and which view each part of a face asks for. The cube stands in the
// model's world (Y up, the front towards +Z, the right towards +X) and turns with the camera, so
// it shows where the top and the front are. Drawn orthographic: every face is a parallelogram,
// an affine map of a square, which SVG draws as one `matrix()`.

/** A direction of the world, each of -1, 0 or 1. */
export type Toward = readonly [number, number, number];

export type FaceId = 'front' | 'back' | 'right' | 'left' | 'top' | 'bottom';

interface FaceDef {
  id: FaceId;
  /** Out of the cube. */
  n: Toward;
  /** Right and down on the face, read from outside (the top with the front at its foot). */
  u: Toward;
  v: Toward;
}

const FACES: readonly FaceDef[] = [
  { id: 'front', n: [0, 0, 1], u: [1, 0, 0], v: [0, -1, 0] },
  { id: 'right', n: [1, 0, 0], u: [0, 0, -1], v: [0, -1, 0] },
  { id: 'back', n: [0, 0, -1], u: [-1, 0, 0], v: [0, -1, 0] },
  { id: 'left', n: [-1, 0, 0], u: [0, 0, 1], v: [0, -1, 0] },
  { id: 'top', n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { id: 'bottom', n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, -1] },
];

/** The side of a face in its own units: its parts and its words are laid out in 0 to 100. */
export const FACE_UNITS = 100;
/** Of a face's side: the band along an edge that asks for that edge's view, a corner for its corner's. */
const EDGE = 0.24;
/** A face this nearly edge-on is not drawn. */
const EDGE_ON = 0.03;

export interface CubeZone {
  /** The view it asks for. */
  toward: Toward;
  /** `"1,1,0"`: the same part seen on two or three faces has one key. */
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CubeFace {
  id: FaceId;
  /** SVG's `matrix(a b c d e f)` from the face's units to the picture's pixels. */
  matrix: string;
  zones: readonly CubeZone[];
}

const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** `toward` as its key. */
export const zoneKey = (toward: Toward): string => toward.join(',');

/** A face's nine parts: its middle, its four edges and its four corners. */
function zonesOf(face: FaceDef): CubeZone[] {
  const bands = [
    [0, EDGE],
    [EDGE, 1 - EDGE],
    [1 - EDGE, 1],
  ] as const;
  const zones: CubeZone[] = [];
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < 3; i++) {
      const [x, y, z] = [0, 1, 2].map((k) => face.n[k] + (i - 1) * face.u[k] + (j - 1) * face.v[k]);
      const toward: Toward = [x, y, z];
      const [x0, x1] = bands[i];
      const [y0, y1] = bands[j];
      zones.push({
        toward,
        key: zoneKey(toward),
        x: x0 * FACE_UNITS,
        y: y0 * FACE_UNITS,
        width: (x1 - x0) * FACE_UNITS,
        height: (y1 - y0) * FACE_UNITS,
      });
    }
  return zones;
}

const ZONES = new Map(FACES.map((face) => [face.id, zonesOf(face)]));

/**
 * The faces a camera at `theta` (around the up axis, from the front towards the right) and `phi`
 * (down from straight above) sees, on a picture `size` pixels square with the cube's half side
 * `half` pixels, around its middle.
 */
export function cubeFaces(theta: number, phi: number, size: number, half: number): CubeFace[] {
  const [st, ct, sp, cp] = [Math.sin(theta), Math.cos(theta), Math.sin(phi), Math.cos(phi)];
  // From the model to the camera, the camera's right and its up (no roll: the world's up stays up).
  const eye = [sp * st, cp, sp * ct];
  const right = [ct, 0, -st];
  const up = [-cp * st, sp, -cp * ct];
  // On the picture, down is +y.
  const at = (w: readonly number[]) => [dot(w, right), -dot(w, up)];
  const mid = size / 2;
  const out: CubeFace[] = [];
  for (const face of FACES) {
    if (dot(face.n, eye) <= EDGE_ON) continue;
    const corner = [0, 1, 2].map((k) => face.n[k] - face.u[k] - face.v[k]);
    const [ux, uy] = at(face.u);
    const [vx, vy] = at(face.v);
    const [ox, oy] = at(corner);
    const k = (2 * half) / FACE_UNITS;
    const n = (x: number) => Number(x.toFixed(4));
    out.push({
      id: face.id,
      matrix: `matrix(${[ux * k, uy * k, vx * k, vy * k, mid + ox * half, mid + oy * half].map(n).join(' ')})`,
      zones: ZONES.get(face.id) ?? [],
    });
  }
  return out;
}
