// The field of signs behind New chat: faint lines of monospaced signs laid out as code is (an
// indent, words of two to eight signs, gaps, columns 50 cells apart). At rest a sign now and then
// brightens and another changes; under the pointer the signs within its reach brighten, change and
// step aside, the spaces there show passing signs, and what it passed fades behind it. The page's
// words and its card stand in a hole the field leaves clear and fades in around. Everything it does
// goes by the time that passed, never by frames: it is drawn at the screen's own rate while the
// pointer is in, and the light stays with the pointer at any rate. Pure: the view
// (GlyphField.svelte) draws what `draw` hands it and decides when.

/** A cell of the field, px: one sign is centred in each. */
export const CELL = { w: 12, h: 20 } as const;
export const SIGNS = '{}[]()<>/\\=+-*;:._#$&|!?~01aceilmnorstufx';
/** How often it is drawn at rest, frames a second; while the pointer is in or its trail fades, every frame. */
export const FPS = { rest: 15 } as const;
/** A frame's time at the old rate the field's numbers were made at, ms: what `step` takes by default. */
export const FRAME_MS = 1000 / 30;
/** A cell without a sign. */
const SPACE = 255;
/** How far the pointer reaches, px. */
const REACH = 150;
/** The time the light takes to come most of the way to the pointer (1 - 1/e of it), ms. */
const FOLLOW_MS = 40;
/** The time the pointer's presence, and a lit sign's light, take to come or go most of the way, ms. */
const FADE_MS = 540;
/** Signs that change by themselves, a second. */
const SWAPS_PER_S = 90;
/** How often a sign the pointer lights fully changes, a second. */
const CHANGES_PER_S = 3;
/** The share of the hole that is clear; the field fades in from there to its edge. */
const CLEAR = 0.52;
const TAU = Math.PI * 2;

/** A seeded generator: the same size makes the same field. */
export function generator(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** The ellipse the field keeps away from, px from the field's top left: centre and radii. */
export interface Hole {
  x: number;
  y: number;
  rx: number;
  ry: number;
}

/** Where a sign is drawn: its index in `SIGNS`, its cell's centre with the step aside, its alpha. */
export type Paint = (sign: number, x: number, y: number, alpha: number) => void;

export class Field {
  w = 0;
  h = 0;
  cols = 0;
  rows = 0;
  /** Each cell's sign, an index in `SIGNS`, or `SPACE`. */
  cells = new Uint8Array(0);
  /** How lit each cell is by the pointer, fading. */
  heat = new Float32Array(0);
  /** Each cell's phase: when it brightens by itself, and the passing signs of a space. */
  phase = new Float32Array(0);
  /** The pointer as drawn (it eases to where it is), and how much it is in. */
  px = 0;
  py = 0;
  on = 0;
  #tx = 0;
  #ty = 0;
  #inside = false;
  /** What the time since the last step does to a lit sign: what of its light stays, how likely it changes. */
  #keep = 1;
  #change = 0;
  /** Signs owed a change by themselves, a fraction carried to the next step. */
  #swaps = 0;
  hole: Hole | null = null;
  readonly #rnd: () => number;

  constructor(seed = 24) {
    this.#rnd = generator(seed);
  }

  /** The field for a size, px; laid out again only when its cells change. */
  resize(w: number, h: number): void {
    const cols = Math.ceil(w / CELL.w);
    const rows = Math.ceil(h / CELL.h);
    this.w = w;
    this.h = h;
    if (cols === this.cols && rows === this.rows) return;
    this.cols = cols;
    this.rows = rows;
    const n = cols * rows;
    const rnd = this.#rnd;
    this.cells = new Uint8Array(n).fill(SPACE);
    this.heat = new Float32Array(n);
    this.phase = Float32Array.from({ length: n }, () => rnd() * TAU);
    for (let r = 0; r < rows; r++)
      for (let b = 0; b < cols; b += 50) {
        // About a fifth of the lines of a column are empty; the others end 14 to 46 cells in.
        const end = rnd() < 0.22 ? 0 : Math.min(cols, b + 14 + Math.floor(rnd() * 32));
        for (let x = b + Math.floor(rnd() * 4) * 2; x < end; x += rnd() < 0.8 ? 1 : 2 + Math.floor(rnd() * 6))
          for (let l = 2 + Math.floor(rnd() * 7); l > 0 && x < end; l--, x++)
            this.cells[r * cols + x] = this.#sign();
      }
  }

  #sign(): number {
    return Math.floor(this.#rnd() * SIGNS.length);
  }

  /** The pointer is at x, y px; when it comes back after its trail faded it is there at once. */
  point(x: number, y: number): void {
    this.#tx = x;
    this.#ty = y;
    if (!this.#inside && this.on < 0.05) {
      this.px = x;
      this.py = y;
    }
    this.#inside = true;
  }

  leave(): void {
    this.#inside = false;
  }

  /** The pointer gone and nothing lit: the field at rest, for a still frame. */
  calm(): void {
    this.#inside = false;
    this.on = 0;
    this.heat.fill(0);
  }

  get inside(): boolean {
    return this.#inside;
  }

  /** The pointer is in, or what it lit still fades: the field is drawn at every frame. */
  get lively(): boolean {
    return this.#inside || this.on > 0.05;
  }

  /**
   * `ms` on: the light eases to where the pointer is, its presence comes or goes, a few signs change;
   * the next `draw` fades what is lit by as much time.
   */
  step(ms = FRAME_MS): void {
    const dt = Math.max(0, ms);
    const follow = 1 - Math.exp(-dt / FOLLOW_MS);
    this.px += (this.#tx - this.px) * follow;
    this.py += (this.#ty - this.py) * follow;
    this.on += ((this.#inside ? 1 : 0) - this.on) * (1 - Math.exp(-dt / FADE_MS));
    this.#keep = Math.exp(-dt / FADE_MS);
    this.#change = (CHANGES_PER_S * dt) / 1000;
    this.#swaps += (SWAPS_PER_S * dt) / 1000;
    for (; this.#swaps >= 1; this.#swaps--) {
      const j = Math.floor(this.#rnd() * this.cells.length);
      if (this.cells[j] !== SPACE) this.cells[j] = this.#sign();
    }
  }

  /**
   * Hands each sign to draw to `paint`, at `t` seconds, `alpha` being the field's own at rest.
   * Nothing in the clear part of the hole is handed; a sign that would be invisible neither. What is
   * lit fades by the time of the last `step`, once: drawn again without a step, it stays.
   */
  draw(paint: Paint, t: number, alpha: number): void {
    const { cols, cells, heat, phase, px, py, on, hole } = this;
    const n = cells.length;
    const reach = on > 0.001;
    const keep = this.#keep;
    const change = this.#change;
    this.#keep = 1;
    this.#change = 0;
    for (let i = 0; i < n; i++) {
      const col = i % cols;
      const x = col * CELL.w + CELL.w / 2;
      const y = ((i - col) / cols) * CELL.h + CELL.h / 2;
      let fade = 1;
      if (hole) {
        const ex = (x - hole.x) / hole.rx;
        const ey = (y - hole.y) / hole.ry;
        const e = ex * ex + ey * ey;
        if (e < CLEAR * CLEAR) {
          heat[i] = 0;
          continue;
        }
        if (e < 1) fade = (Math.sqrt(e) - CLEAR) / (1 - CLEAR);
      }
      const dx = x - px;
      const dy = y - py;
      const d = reach ? Math.sqrt(dx * dx + dy * dy) || 1 : REACH;
      const near = reach ? on * Math.max(0, 1 - d / REACH) : 0;
      const h = (heat[i] = Math.max(heat[i] * keep, near));
      const space = cells[i] === SPACE;
      if (space && h < 0.12) continue;
      if (!space && h > 0.3 && change > 0 && this.#rnd() < h * change) cells[i] = this.#sign();
      let a: number;
      if (space) a = h * 0.3;
      else {
        // Now and then a sign brightens by itself: a short peak of its slow wave.
        const s = Math.max(0, Math.sin(t * 0.45 + phase[i]));
        const s2 = s * s;
        const s4 = s2 * s2;
        a = alpha * (0.9 + 2.4 * s4 * s4) + h * 0.5;
      }
      a = Math.min(1, a) * fade;
      if (a < 0.004) continue;
      // A sign within reach steps aside, up to 12 px at the pointer.
      const push = (near * near * 12) / d;
      const sign = space ? Math.floor(phase[i] * 977 + t * 9) % SIGNS.length : cells[i];
      paint(sign, x + dx * push, y + dy * push, a);
    }
  }
}

/** The hole around the page's group (its title and card), from the group's box in the field, px. */
export function holeAround(box: { x: number; y: number; width: number; height: number }): Hole | null {
  if (box.width <= 0 || box.height <= 0) return null;
  return {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
    rx: box.width * 0.8,
    ry: box.height * 1.02,
  };
}
