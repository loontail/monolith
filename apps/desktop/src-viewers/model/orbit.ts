// The camera's orbit around the model (W5-04): turn, pan, zoom, fit. Plain numbers, no DOM:
// the worker has none, and three's OrbitControls wants one.

import { MathUtils, Spherical, Vector3, type PerspectiveCamera } from 'three';

const POLE = 0.001;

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
    const half = MathUtils.degToRad(fovDegrees) / 2;
    // The narrower of the two angles decides.
    const narrow = Math.atan(Math.tan(half) * Math.min(1, aspect > 0 ? aspect : 1));
    this.target.set(0, 0, 0);
    this.#at.set((this.#radius / Math.sin(narrow)) * 1.05, Math.PI * 0.38, Math.PI * 0.2);
  }

  /** A drag by CSS pixels in a view `height` pixels high: half a turn per height. */
  turn(dx: number, dy: number, height: number): void {
    const step = Math.PI / Math.max(1, height);
    this.#at.theta -= dx * step;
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
