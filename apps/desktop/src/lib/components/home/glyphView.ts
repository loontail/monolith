// The field of signs (glyphs.ts) on a canvas under New chat's page (glyphPaint.ts draws it). One
// loop: at rest a timer waits out the frame's gap and the frame after it draws, 15 frames a second,
// so the page is not woken at every refresh of the screen; while the pointer is in or its trail
// fades, every frame of the screen, each moved on by the time since the last, so the light under
// the pointer keeps up with it. It runs only while the field is on screen (in view, the window not
// hidden or minimized, no modal dialog over the window) and the window has the focus or the pointer
// is over it; for a user who prefers less motion it is one still frame, drawn again when its size,
// the hole or the colour changes. The pointer is read from the page around it (the canvas takes no
// input). The canvas has the screen's density, capped; the colour is the theme's text and the signs'
// font code's, read again when <html> changes (the theme, the text size, the code font). Nothing in
// the loop reads the layout.

import { modalOpen } from '$lib/keys/modal';
import { Field, FPS, type Hole } from './glyphs';
import { painterOf, signsFont, type Painter } from './glyphPaint';

/** The canvas never has more device pixels than this: a large or dense screen draws coarser. */
const MAX_PIXELS = 4_000_000;
/** The still frame's moment, s. */
const STILL_T = 20;
/** The longest step a frame moves the field on, ms: after a pause it takes up where it was. */
const LONGEST_STEP = 100;
/** The field's alpha at rest: a touch more on a light ground, where the same alpha reads weaker. */
const ALPHA = { dark: 0.075, light: 0.1 } as const;

export class GlyphView {
  readonly #canvas: HTMLCanvasElement;
  readonly #host: HTMLElement;
  readonly #field = new Field();
  #painter: Painter | null = null;
  /** The screen's density the canvas was sized for (a window moved to another screen changes it). */
  #density = 0;
  #alpha: number = ALPHA.dark;
  #colour = '';
  /** The signs' font the strip was cut in. */
  #font = '';
  /** The host's box on screen, read when it changes size and when the pointer comes in. */
  #at = { left: 0, top: 0 };
  #still = false;
  #seen = true;
  #shown = true;
  #focused = true;
  /** A modal dialog is over the window: the field is not seen, and what blurs over it need not change. */
  #covered = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #raf = 0;
  #last = 0;
  readonly #t0 = performance.now();
  readonly #stops: (() => void)[] = [];

  constructor(canvas: HTMLCanvasElement, host: HTMLElement) {
    this.#canvas = canvas;
    this.#host = host;
  }

  /**
   * Follows its size, its place on screen, the pointer and the look; returns how to stop. Where the
   * canvas cannot be drawn on, or nothing tells its size (tests), there is no field.
   */
  start(): () => void {
    const host = this.#host;
    if (typeof ResizeObserver === 'undefined') return () => {};
    this.#painter = painterOf(this.#canvas, () => this.#redraw());
    if (!this.#painter) return () => {};
    this.#restyle(true);
    const sized = new ResizeObserver(([entry]) => {
      if (!entry) return;
      this.#place();
      this.#resize(entry.contentRect.width, entry.contentRect.height);
    });
    sized.observe(host);
    this.#stops.push(() => sized.disconnect());
    if (typeof IntersectionObserver !== 'undefined') {
      const seen = new IntersectionObserver(([entry]) => {
        if (entry) this.#set(() => (this.#seen = entry.isIntersecting));
      });
      seen.observe(this.#canvas);
      this.#stops.push(() => seen.disconnect());
    }
    const move = (e: PointerEvent) => {
      this.#field.point(e.clientX - this.#at.left, e.clientY - this.#at.top);
      this.#schedule();
    };
    const enter = (e: PointerEvent) => {
      this.#place();
      move(e);
    };
    const leave = () => this.#field.leave();
    host.addEventListener('pointerenter', enter);
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerleave', leave);
    this.#stops.push(() => {
      host.removeEventListener('pointerenter', enter);
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerleave', leave);
    });
    // The theme, the text size: whatever <html> changes may change the colour.
    const looked = new MutationObserver(() => this.#restyle());
    looked.observe(document.documentElement, { attributes: true });
    this.#stops.push(() => looked.disconnect());
    // A modal dialog that comes or goes (every one says so itself, `aria-modal`).
    const covered = () => this.#set(() => (this.#covered = modalOpen()));
    const dialogs = new MutationObserver(covered);
    dialogs.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-modal', 'data-state'],
    });
    this.#stops.push(() => dialogs.disconnect());
    covered();
    return () => {
      this.#halt();
      for (const stop of this.#stops.splice(0)) stop();
      this.#painter = null;
    };
  }

  /** Where the page's words are: the field keeps away. */
  setHole(hole: Hole | null): void {
    const was = this.#field.hole;
    if (was && hole && was.x === hole.x && was.y === hole.y && was.rx === hole.rx && was.ry === hole.ry)
      return;
    this.#field.hole = hole;
    if (this.#still) this.#redraw();
  }

  /** Less motion: one still frame. */
  setStill(still: boolean): void {
    this.#set(() => (this.#still = still));
    if (still) this.#redraw();
  }

  /** The window is on screen; it has the focus. */
  setWindow(shown: boolean, focused: boolean): void {
    this.#set(() => {
      this.#shown = shown;
      this.#focused = focused;
    });
  }

  // ---- The loop ----

  #set(change: () => void): void {
    change();
    if (this.#runs()) this.#schedule();
    else this.#halt();
  }

  #runs(): boolean {
    return (
      this.#painter !== null &&
      !this.#still &&
      this.#seen &&
      this.#shown &&
      !this.#covered &&
      this.#field.w > 0 &&
      (this.#focused || this.#field.lively)
    );
  }

  /** The least time between two frames, ms: none while the pointer is in or its trail fades. */
  #gap(): number {
    return this.#field.lively ? 0 : 1000 / FPS.rest;
  }

  #schedule(): void {
    if (this.#raf || this.#timer !== undefined || !this.#runs()) return;
    // The timer ends half a refresh early; the first frame due after it draws.
    const wait = this.#last + this.#gap() - performance.now() - 8;
    if (wait <= 0) this.#raf = requestAnimationFrame(this.#frame);
    else
      this.#timer = setTimeout(() => {
        this.#timer = undefined;
        if (this.#runs()) this.#raf = requestAnimationFrame(this.#frame);
      }, wait);
  }

  readonly #frame = (now: number): void => {
    this.#raf = 0;
    if (!this.#runs()) return;
    // Early by more than the screen's jitter: the next frame draws.
    if (now - this.#last < this.#gap() - 2) {
      this.#raf = requestAnimationFrame(this.#frame);
      return;
    }
    if (window.devicePixelRatio !== this.#density) this.#resize(this.#field.w, this.#field.h);
    // By the time since the last frame: the same at any rate of the screen.
    const step = this.#last === 0 ? 0 : Math.min(LONGEST_STEP, now - this.#last);
    this.#last = now;
    this.#field.step(step);
    this.#painter?.paint(this.#field, this.#time(now), this.#alpha);
    this.#schedule();
  };

  #halt(): void {
    if (this.#raf) cancelAnimationFrame(this.#raf);
    clearTimeout(this.#timer);
    this.#raf = 0;
    this.#timer = undefined;
  }

  #time(now: number): number {
    return (now - this.#t0) / 1000 + STILL_T;
  }

  // ---- What it draws on ----

  #place(): void {
    const box = this.#host.getBoundingClientRect();
    this.#at = { left: box.left, top: box.top };
  }

  #resize(w: number, h: number): void {
    this.#density = window.devicePixelRatio;
    const dpr = Math.min(2, this.#density || 1, Math.sqrt(MAX_PIXELS / Math.max(1, w * h)));
    const [cw, ch] = [Math.round(w * dpr), Math.round(h * dpr)];
    if (this.#canvas.width !== cw || this.#canvas.height !== ch) {
      this.#canvas.width = cw;
      this.#canvas.height = ch;
    }
    this.#painter?.size(cw, ch, dpr);
    this.#field.resize(w, h);
    // A canvas that changes size is cleared: drawn again at once.
    this.#redraw();
    this.#schedule();
  }

  /**
   * The colour and the alpha, from the canvas's own style (its colour is the theme's text): the
   * signs are cut again when they changed, or when their font came (`cut`).
   */
  #restyle(cut = false): void {
    const look = getComputedStyle(this.#canvas);
    const alpha = look.colorScheme.includes('light') ? ALPHA.light : ALPHA.dark;
    const font = signsFont();
    if (!cut && look.color === this.#colour && alpha === this.#alpha && font === this.#font) return;
    // A font that changed (the code font, the text size) is cut again once it is in.
    if (font !== this.#font) void document.fonts?.load(font).then(() => this.#restyle(true));
    this.#font = font;
    this.#colour = look.color;
    this.#alpha = alpha;
    this.#painter?.restyle(look.color);
    this.#redraw();
  }

  /** Drawn again as it is: the still frame, or the last moment of a field that waits or runs. */
  #redraw(): void {
    if (!this.#painter || this.#field.w <= 0) return;
    if (this.#still) {
      this.#field.calm();
      this.#painter.paint(this.#field, STILL_T, this.#alpha);
    } else this.#painter.paint(this.#field, this.#time(this.#last || performance.now()), this.#alpha);
  }
}
