// How large the next frame may be. A file can draw a million full-screen layers in a
// few hundred kilobytes; at full size one such frame holds the graphics card for seconds, and
// Windows then resets it, for every window. So the first frame of a model is tiny, its time on
// the card is measured, and the size grows only while the measured time says the next step
// stays short. Later frames are measured too: a view that gets slow gets smaller pixels, and
// none is submitted before the last one is done.

/** The first frame's longer side, in pixels. */
export const FIRST_SIDE = 24;
/** A frame predicted above this is not drawn at that size. */
export const FRAME_MAX_MS = 250;
/** A model whose tiny first frame takes longer is refused. */
export const REFUSE_MS = 2000;
/** Frames above this while the user turns the model get smaller, below it larger again. */
const SLOW_MS = 60;
const FAST_MS = 14;
const MIN_SCALE = 1 / 16;
/** A smaller step is not worth another frame. */
const GROW_MIN = 1.05;

/** Above this the buffer only costs: no screen shows the difference. */
export const MAX_DPR = 2;

/** The window's device pixel ratio as the drawing buffer follows it. */
export function pixelRatio(dpr: number): number {
  return Number.isFinite(dpr) && dpr > 0 ? Math.min(MAX_DPR, Math.max(0.5, dpr)) : 1;
}

export type Verdict = 'ramping' | 'ready' | 'refused';

export class Pacer {
  /** Of the full size, per side. */
  #scale = 1;
  #ramping = true;
  #ready = false;

  /** A new model in a view of this many pixels: back to a tiny frame. */
  restart(width: number, height: number): void {
    this.#scale = Math.min(1, FIRST_SIDE / Math.max(1, width, height));
    this.#ramping = this.#scale < 1;
    this.#ready = false;
  }

  /** The renderer's pixel ratio: drawing-buffer pixels per CSS pixel. */
  ratio(dpr: number): number {
    return pixelRatio(dpr) * this.#scale;
  }

  get scale(): number {
    return this.#scale;
  }

  get ready(): boolean {
    return this.#ready;
  }

  /** Whether a still view would look better with another frame. */
  get coarse(): boolean {
    return this.#scale < 1;
  }

  /** The card took `ms` for the last frame (its whole time, submit to done). */
  measured(ms: number, moving: boolean): Verdict {
    if (!this.#ready && ms > REFUSE_MS) return 'refused';
    if (this.#ramping) {
      // The next step has at most 16 times the pixels.
      for (const step of [4, 2]) {
        const next = Math.min(1, this.#scale * step);
        const times = (next / this.#scale) ** 2;
        if (ms * times <= FRAME_MAX_MS) {
          this.#scale = next;
          if (next >= 1) this.#ramping = false;
          else return 'ramping';
          break;
        }
        if (step === 2) this.#ramping = false;
      }
      this.#ready = true;
      return 'ready';
    }
    this.#ready = true;
    if (ms > FRAME_MAX_MS || (moving && ms > SLOW_MS)) {
      // Straight to the size that fits, not by halves: one slow frame is enough.
      this.#scale = Math.max(MIN_SCALE, this.#scale * Math.sqrt(SLOW_MS / 2 / ms));
    } else if (this.#scale < 1) {
      // A view at rest grows while the next frame, as if all of its time were pixels, stays
      // under the limit: a frame's time also holds what does not grow with its size (the
      // vertices, waiting for the card), so a slow first measure must not keep it coarse.
      const limit = moving ? FAST_MS * 2 : FRAME_MAX_MS;
      const step = Math.min(moving ? 1.5 : 2, Math.sqrt(limit / Math.max(ms, 0.01)));
      if (step > GROW_MIN) this.#scale = Math.min(1, this.#scale * step);
    }
    return 'ready';
  }
}
