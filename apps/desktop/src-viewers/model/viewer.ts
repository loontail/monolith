// Draws a checked model: the scene around it (light, grid, axes, background), the
// camera, and one frame whenever something changed. Nothing draws while nothing changes, and
// no frame is submitted before the last one is done on the card (pacer.ts). Fit and the view
// cube's views fly the camera there; where it looks from goes out after each change.
//
// The model is scaled to radius 1 around the origin, so units from microns to kilometres all
// meet the same clip planes; sizes are reported in the file's own units.

import {
  AmbientLight,
  AxesHelper,
  Box3,
  Color,
  DirectionalLight,
  GridHelper,
  Group,
  Material,
  NeutralToneMapping,
  PMREMGenerator,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
  type Mesh,
  type Object3D,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Command, ModelBackground, ModelUp, Theme } from '../../src/lib/viewers/protocol';
import type { Loaded } from './load';
import type { GroundTones, PlainTone, SceneTones } from './tones';
import { Orbit, anglesToward, between, type Pose } from './orbit';
import { Pacer, pixelRatio } from './pacer';
import type { ModelViewState } from './wire';

const FOV = 40;
/** A view that has not moved for this long rests. */
const STILL_MS = 400;
/** How long the camera flies to a view. */
export const FLIGHT_MS = 360;

/** Fast at first, slow at the end. */
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** The grid's step for a model of this size: 1, 2 or 5 times a power of ten, about 10 cells. */
export function gridStep(size: number): number {
  if (!(size > 0) || !Number.isFinite(size)) return 0;
  const raw = size / 10;
  const power = 10 ** Math.floor(Math.log10(raw));
  const n = raw / power;
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * power;
}

export interface ViewerEvents {
  /** The first full frame is on screen. */
  shown(): void;
  /** Even a tiny frame takes too long, or the card is gone. */
  failed(why: 'tooComplex' | 'noWebgl'): void;
  view(state: ModelViewState): void;
  /** Where the camera looks from: around the up axis and down from above, in radians. */
  camera(theta: number, phi: number): void;
}

export class Viewer {
  readonly renderer: WebGLRenderer;
  readonly #events: ViewerEvents;
  #tones: SceneTones;
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(FOV, 1, 0.01, 100);
  readonly #orbit = new Orbit();
  readonly #pacer = new Pacer();
  /** Scales and centres the model. */
  readonly #stage = new Group();
  /** Turns a Z-up file. */
  readonly #turned = new Group();
  readonly #materials = new Set<Material & { wireframe?: boolean }>();
  #grid: GridHelper | null = null;
  #axes: AxesHelper | null = null;
  #box = new Box3();
  #step = 0;
  #state: ModelViewState = { wireframe: false, grid: true, axes: true, background: 'theme', up: 'y' };
  #theme: Theme = 'dark';
  #width = 1;
  #height = 1;
  #dpr = 1;
  #dirty = false;
  #scheduled = false;
  /** The model is in the scene: nothing draws before. */
  #live = false;
  #shown = false;
  #over = false;
  #fence: WebGLSync | null = null;
  #fenceAt = 0;
  /** When the user last moved the view: a moving view keeps its pace. */
  #movedAt = 0;
  #lost: ReturnType<typeof setTimeout> | null = null;
  #refine: ReturnType<typeof setTimeout> | null = null;
  /** The camera on its way to a view. */
  #flight: { from: Pose; to: Pose; at: number } | null = null;

  constructor(canvas: OffscreenCanvas, events: ViewerEvents, tones: SceneTones) {
    this.#events = events;
    this.#tones = tones;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = NeutralToneMapping;
    this.#environment();
    // The environment lights only the physical materials; OBJ and FBX bring Phong and Lambert.
    this.#scene.add(new AmbientLight(tones.lamp, 0.4));
    const key = new DirectionalLight(tones.lamp, 1.6);
    key.position.set(0.6, 1, 1.2);
    this.#camera.add(key);
    this.#scene.add(this.#camera, this.#stage);
    this.#stage.add(this.#turned);
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.#fence = null;
      this.#lost = setTimeout(() => this.#fail('noWebgl'), 8000);
    });
    canvas.addEventListener('webglcontextrestored', () => {
      if (this.#lost) clearTimeout(this.#lost);
      this.#lost = null;
      // three sends the model again; what was drawn on the card is made again here.
      this.#environment();
      this.#paint();
      this.#pacer.restart(this.#width * this.#dpr, this.#height * this.#dpr);
      this.invalidate();
    });
  }

  get step(): number {
    return this.#step;
  }

  get state(): ModelViewState {
    return { ...this.#state };
  }

  /** Which compressed textures the card reads (ktx2.ts). */
  compression(): { bptc: boolean; s3tc: boolean } {
    const has = (name: string) => this.renderer.extensions.has(name);
    return {
      bptc: has('EXT_texture_compression_bptc'),
      s3tc: has('WEBGL_compressed_texture_s3tc') && has('WEBGL_compressed_texture_s3tc_srgb'),
    };
  }

  async show(loaded: Loaded): Promise<void> {
    this.#box = loaded.summary.box.clone();
    this.#state.up = loaded.up;
    this.#turned.add(loaded.root);
    this.#collect(loaded.root);
    this.#stageModel();
    this.#fit();
    this.#paint();
    this.#pacer.restart(this.#width * this.#dpr, this.#height * this.#dpr);
    // Shaders compile off this thread where the driver can.
    await this.renderer.compileAsync(this.#scene, this.#camera);
    this.#live = true;
    this.#events.view(this.state);
    this.#told();
    this.invalidate();
  }

  resize(width: number, height: number, dpr: number): void {
    this.#width = Math.max(1, Math.round(width));
    this.#height = Math.max(1, Math.round(height));
    this.#dpr = pixelRatio(dpr);
    this.#camera.aspect = this.#width / this.#height;
    this.#orbit.apply(this.#camera);
    this.invalidate();
  }

  /** The app's theme, and the scene's colours anew where the dark palette changed with it. */
  theme(theme: Theme, tones?: SceneTones): void {
    this.#theme = theme;
    if (tones) this.#tones = tones;
    this.#paint();
    this.invalidate();
  }

  turn(dx: number, dy: number): void {
    this.#flight = null;
    this.#orbit.turn(dx, dy, this.#height);
    this.#moved();
  }

  pan(dx: number, dy: number): void {
    this.#flight = null;
    this.#orbit.pan(dx, dy, this.#height, this.#camera);
    this.#moved();
  }

  dolly(factor: number): void {
    this.#flight = null;
    this.#orbit.dolly(factor);
    this.#moved();
  }

  command(c: Command): void {
    switch (c.name) {
      case 'zoom':
        if (c.to === 'in') this.dolly(0.8);
        else if (c.to === 'out') this.dolly(1.25);
        return;
      case 'fit':
        this.#fly(this.#orbit.home(FOV, this.#camera.aspect));
        return;
      case 'view': {
        const { theta, phi } = anglesToward(c.x, c.y, c.z);
        this.#fly(this.#orbit.fitted(theta, phi, FOV, this.#camera.aspect));
        return;
      }
      case 'wireframe':
        this.#state.wireframe = c.on;
        for (const m of this.#materials) m.wireframe = c.on;
        break;
      case 'grid':
        this.#state.grid = c.on;
        this.#helpers();
        break;
      case 'axes':
        this.#state.axes = c.on;
        this.#helpers();
        break;
      case 'background':
        this.#state.background = c.to;
        this.#paint();
        break;
      case 'up':
        this.#state.up = c.axis;
        this.#stageModel();
        this.#fit();
        this.#told();
        break;
      default:
        return;
    }
    this.#events.view(this.state);
    this.invalidate();
  }

  invalidate(): void {
    this.#dirty = true;
    this.#schedule();
  }

  // ---- the scene -------------------------------------------------------------------------

  /** The light around the model: a small room, drawn once into a texture on the card. */
  #environment(): void {
    this.#scene.environment?.dispose();
    const room = new RoomEnvironment();
    const pmrem = new PMREMGenerator(this.renderer);
    this.#scene.environment = pmrem.fromScene(room, 0.04).texture;
    this.#scene.environmentIntensity = 0.55;
    pmrem.dispose();
    room.dispose();
  }

  /** Keeps the materials Wireframe turns, and paints those of ours the model gave no colour. */
  #collect(root: Object3D): void {
    root.traverse((o) => {
      const m = (o as Mesh).material as Material | Material[] | undefined;
      for (const one of Array.isArray(m) ? m : m ? [m] : []) {
        if ('wireframe' in one) this.#materials.add(one as Material & { wireframe?: boolean });
        const plain = one.userData.plain as PlainTone | undefined;
        if (plain !== undefined && 'color' in one && one.color instanceof Color)
          one.color.set(plain === 'mesh' ? this.#tones.mesh : this.#tones.meshLine);
      }
    });
  }

  #stageModel(): void {
    const z: ModelUp = 'z';
    this.#turned.rotation.set(this.#state.up === z ? -Math.PI / 2 : 0, 0, 0);
    const size = this.#box.getSize(new Vector3());
    const centre = this.#box.getCenter(new Vector3());
    const radius = size.length() / 2;
    const scale = radius > 0 ? 1 / radius : 1;
    this.#turned.position.set(0, 0, 0);
    const turnedCentre = centre.applyEuler(this.#turned.rotation);
    this.#turned.position.copy(turnedCentre).negate();
    this.#stage.scale.setScalar(scale);
    this.#stage.updateMatrixWorld(true);
    this.#step = gridStep(Math.max(size.x, size.y, size.z));
    this.#helpers();
  }

  #colors(): GroundTones {
    const b: ModelBackground = this.#state.background;
    return this.#tones[b === 'theme' ? this.#theme : b];
  }

  #helpers(): void {
    for (const h of [this.#grid, this.#axes]) {
      h?.parent?.remove(h);
      h?.dispose();
    }
    this.#grid = null;
    this.#axes = null;
    const { grid, main } = this.#colors();
    const scale = this.#stage.scale.x;
    if (this.#state.grid && this.#step > 0) {
      const cell = this.#step * scale;
      // Twice the model's reach, in whole cells, an even number of them.
      const cells = Math.min(80, Math.max(4, 2 * Math.ceil(2 / cell)));
      this.#grid = new GridHelper(cells * cell, cells, main, grid);
      const box = this.#box.clone().applyMatrix4(this.#turned.matrixWorld);
      // A hair below the model, so a flat base does not flicker against it.
      this.#grid.position.set(0, box.min.y - 0.002, 0);
      this.#scene.add(this.#grid);
    }
    if (this.#state.axes) {
      const length = 0.6 / scale;
      this.#axes = new AxesHelper(length);
      // One colour per axis, not the helper's fades.
      const [x, y, z] = this.#tones.axes;
      this.#axes.setColors(new Color(x), new Color(y), new Color(z));
      const origin = new Vector3();
      const far = this.#box.distanceToPoint(origin) * scale > 1;
      if (far) this.#box.getCenter(origin);
      this.#axes.position.copy(origin);
      this.#turned.add(this.#axes);
    }
  }

  #paint(): void {
    this.renderer.setClearColor(new Color(this.#colors().back), 1);
    this.#helpers();
  }

  #fit(): void {
    this.#flight = null;
    this.#orbit.fit(1, FOV, this.#camera.aspect);
    this.#orbit.apply(this.#camera);
  }

  #moved(): void {
    this.#movedAt = performance.now();
    this.#orbit.apply(this.#camera);
    this.#told();
    this.invalidate();
  }

  /** Where the camera looks from, for the view cube. */
  #told(): void {
    this.#events.camera(this.#orbit.theta, this.#orbit.phi);
  }

  /** Flies the camera to `to`; a turn, a pan or a zoom on the way stops it where it is. */
  #fly(to: Pose): void {
    if (!this.#live) {
      this.#orbit.set(to);
      this.#orbit.apply(this.#camera);
      return;
    }
    this.#flight = { from: this.#orbit.pose(), to, at: performance.now() };
    this.#movedAt = performance.now();
    this.invalidate();
  }

  /** The flight's next step at `now`; whether the camera moved. */
  #flown(now: number): boolean {
    const flight = this.#flight;
    if (!flight) return false;
    const t = Math.min(1, (now - flight.at) / FLIGHT_MS);
    this.#orbit.set(between(flight.from, flight.to, easeOut(t)));
    if (t >= 1) this.#flight = null;
    this.#movedAt = now;
    this.#orbit.apply(this.#camera);
    this.#told();
    return true;
  }

  // ---- frames ----------------------------------------------------------------------------

  #schedule(): void {
    if (this.#scheduled || this.#over || !this.#live) return;
    this.#scheduled = true;
    const onFrame = this.#shown && !this.#fence;
    const run = () => {
      this.#scheduled = false;
      this.#frame(onFrame);
    };
    // Until the model shows, a timer: a frame whose tab is hidden gets no animation frames,
    // and the model must still get ready. A frame on the card is waited for by a short timer
    // too: polled once per animation frame, its time would be a whole number of the screen's
    // refreshes (17 ms at 60 Hz), and the pacer would read a quick frame as a slow one.
    if (onFrame) requestAnimationFrame(run);
    else setTimeout(run, this.#fence ? 2 : 4);
  }

  #frame(onFrame: boolean): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (this.#over || this.#lost !== null || gl.isContextLost()) return;
    if (this.#fence) {
      const done = gl.clientWaitSync(this.#fence, 0, 0);
      if (done === gl.TIMEOUT_EXPIRED) {
        this.#schedule();
        return;
      }
      gl.deleteSync(this.#fence);
      this.#fence = null;
      const now = performance.now();
      const was = this.#pacer.scale;
      const moving = now - this.#movedAt < STILL_MS;
      const verdict = this.#pacer.measured(now - this.#fenceAt, moving);
      if (verdict === 'refused') {
        this.#fail('tooComplex');
        return;
      }
      if (verdict === 'ready' && !this.#shown) {
        this.#shown = true;
        this.#events.shown();
        this.#dirty = true;
      }
      if (this.#pacer.scale > was) this.#dirty = true;
      else if (this.#pacer.coarse && moving && !this.#refine) {
        // Sharper once the view rests.
        this.#refine = setTimeout(() => {
          this.#refine = null;
          this.invalidate();
        }, STILL_MS + 50);
      }
    }
    if (this.#flown(performance.now())) this.#dirty = true;
    if (!this.#dirty) return;
    if (this.#shown && !onFrame) {
      // A shown model draws on the screen's frames, not as fast as the card answers.
      this.#schedule();
      return;
    }
    this.#dirty = false;
    const ratio = this.#pacer.ratio(this.#dpr);
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.#width, this.#height, false);
    this.renderer.render(this.#scene, this.#camera);
    this.#fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    this.#fenceAt = performance.now();
    gl.flush();
    this.#schedule();
  }

  #fail(why: 'tooComplex' | 'noWebgl'): void {
    if (this.#over) return;
    this.#over = true;
    this.#events.failed(why);
  }
}
