// The camera's orbit around the model: turn, pan, zoom, fit, and the views of the view cube.
// Plain numbers, no DOM: the worker has none, and three's OrbitControls wants one.

import { MathUtils, Spherical, Vector3, type PerspectiveCamera } from 'three';

const POLE = 0.001;
/** Where Fit looks from: the front right, a little from above. */
const FIT_THETA = Math.PI * 0.2;
const FIT_PHI = Math.PI * 0.38;

/** Where the camera is: its angles, its distance and what it looks at. */
export interface Pose {
  /** Around the up axis, from the front (+Z) towards the right (+X). */
  theta: number;
  /** Down from straight above. */
  phi: number;
  distance: number;
  target: Vector3;
}

/** `angle` in (-π, π]. */
export function wrapAngle(angle: number): number {
  const turned = angle - 2 * Math.PI * Math.floor((angle + Math.PI) / (2 * Math.PI));
  return turned === -Math.PI ? Math.PI : turned;
}

/**
 * The angles of a camera that looks from `x, y, z` (a direction from the model; not all 0) at it.
 * Straight above or below, the front is at the foot of the view (above) or at its top (below).
 */
export function anglesToward(x: number, y: number, z: number): { theta: number; phi: number } {
  const length = Math.hypot(x, y, z);
  if (!(length > 0)) return { theta: FIT_THETA, phi: FIT_PHI };
  const flat = Math.hypot(x, z);
  const theta = flat < 1e-9 ? 0 : Math.atan2(x, z);
  const phi = Math.min(Math.PI - POLE, Math.max(POLE, Math.acos(y / length)));
  return { theta, phi };
}

/** Between two poses at `t` (0 to 1): the angle around the up axis the short way. */
export function between(from: Pose, to: Pose, t: number): Pose {
  const k = Math.min(1, Math.max(0, t));
  return {
    theta: from.theta + wrapAngle(to.theta - from.theta) * k,
    phi: from.phi + (to.phi - from.phi) * k,
    distance: from.distance + (to.distance - from.distance) * k,
    target: from.target.clone().lerp(to.target, k),
  };
}

export class Orbit {
  readonly target = new Vector3();
  readonly #at = new Spherical(1, Math.PI / 3, Math.PI / 4);
  /** The model's radius: zoom limits and clip planes follow it. */
  #radius = 1;

  get distance(): number {
    return this.#at.radius;
  }

  get theta(): number {
    return this.#at.theta;
  }

  get phi(): number {
    return this.#at.phi;
  }

  /** Looks at a sphere of `radius` around the origin from the front right, all of it in view. */
  fit(radius: number, fovDegrees: number, aspect: number): void {
    this.#radius = radius > 0 && Number.isFinite(radius) ? radius : 1;
    this.set(this.home(fovDegrees, aspect));
  }

  /** The pose that sees the whole model from these angles. */
  fitted(theta: number, phi: number, fovDegrees: number, aspect: number): Pose {
    const half = MathUtils.degToRad(fovDegrees) / 2;
    // The narrower of the two angles decides.
    const narrow = Math.atan(Math.tan(half) * Math.min(1, aspect > 0 ? aspect : 1));
    return { theta, phi, distance: (this.#radius / Math.sin(narrow)) * 1.05, target: new Vector3() };
  }

  /** Fit's pose, from the front right. */
  home(fovDegrees: number, aspect: number): Pose {
    return this.fitted(FIT_THETA, FIT_PHI, fovDegrees, aspect);
  }

  pose(): Pose {
    return {
      theta: this.#at.theta,
      phi: this.#at.phi,
      distance: this.#at.radius,
      target: this.target.clone(),
    };
  }

  set(pose: Pose): void {
    this.#at.set(pose.distance, Math.min(Math.PI - POLE, Math.max(POLE, pose.phi)), wrapAngle(pose.theta));
    this.target.copy(pose.target);
  }

  /** A drag by CSS pixels in a view `height` pixels high: half a turn per height. */
  turn(dx: number, dy: number, height: number): void {
    const step = Math.PI / Math.max(1, height);
    this.#at.theta = wrapAngle(this.#at.theta - dx * step);
    this.#at.phi = Math.min(Math.PI - POLE, Math.max(POLE, this.#at.phi - dy * step));
  }

  /** Moves the target with the pointer, at the target's depth. */
  pan(dx: number, dy: number, height: number, camera: PerspectiveCamera): void {
    const visible = 2 * this.#at.radius * Math.tan(MathUtils.degToRad(camera.fov) / 2);
    const perPixel = visible / Math.max(1, height);
    const right = new Vector3().setFromMatrixColumn(camera.matrix, 0);
    const up = new Vector3().setFromMatrixColumn(camera.matrix, 1);
    this.target.addScaledVector(right, -dx * perPixel).addScaledVector(up, dy * perPixel);
    // Never so far that the model is lost.
    this.target.clampLength(0, this.#radius * 20);
  }

  /** Nearer (below 1) or farther (above 1). */
  dolly(factor: number): void {
    if (!(factor > 0 && Number.isFinite(factor))) return;
    this.#at.radius = Math.min(this.#radius * 100, Math.max(this.#radius * 0.002, this.#at.radius * factor));
  }

  apply(camera: PerspectiveCamera): void {
    camera.position.setFromSpherical(this.#at).add(this.target);
    camera.up.set(0, 1, 0);
    camera.lookAt(this.target);
    // What can be seen: the model (radius 1 around the origin) and the grid around it.
    const reach = camera.position.length() + this.#radius * 8;
    camera.far = reach;
    camera.near = Math.max(reach / 20_000, (camera.position.length() - this.#radius * 8) * 0.5);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
}
