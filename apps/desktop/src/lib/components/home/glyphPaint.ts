// How the field of signs reaches its canvas. The signs are cut once into a strip, one tile each at
// the canvas's density, and stamped from there with their alpha: on the GPU in one draw (WebGL 2,
// the strip a texture, each sign an instance), else with the canvas's 2D drawing, one stamp a sign.
// A lost GPU context draws nothing until it is restored, then everything is made again.

import { fontOf } from '@monolith/design-system/typography';
import { CELL, SIGNS, type Field } from './glyphs';

/** The signs' font: code's, at the text size on screen, `dpr` times larger. */
export const signsFont = (dpr = 1): string => fontOf('code', { scale: dpr });

export interface Painter {
  /** The canvas's size, device px, and the density the signs are cut at. */
  size(width: number, height: number, dpr: number): void;
  /** The signs' colour (a CSS colour); the strip is cut again (also for a font that came). */
  restyle(colour: string): void;
  /** One frame: the canvas cleared, then each sign the field hands, at `t` s, its rest `alpha`. */
  paint(field: Field, t: number, alpha: number): void;
}

/** The painter of `canvas`: the GPU's where it has one, else the 2D one; null: none (tests). */
export function painterOf(canvas: HTMLCanvasElement, restored: () => void): Painter | null {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'low-power',
  });
  if (gl) {
    const made = GlPainter.make(canvas, gl, restored);
    if (made) return made;
  }
  const ctx = canvas.getContext('2d');
  return ctx ? new FlatPainter(canvas, ctx) : null;
}

/** The signs in `colour`, one tile each, at `dpr`. */
function cut(dpr: number, colour: string): { strip: HTMLCanvasElement; w: number; h: number } | null {
  const [w, h] = [Math.ceil(CELL.w * dpr), Math.ceil(CELL.h * dpr)];
  const strip = document.createElement('canvas');
  strip.width = w * SIGNS.length;
  strip.height = h;
  const g = strip.getContext('2d');
  if (!g) return null;
  g.font = signsFont(dpr);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = colour;
  for (let i = 0; i < SIGNS.length; i++) g.fillText(SIGNS.charAt(i), i * w + w / 2, h / 2);
  return { strip, w, h };
}

// ---- The 2D canvas: a stamp a sign ----

class FlatPainter implements Painter {
  readonly #canvas: HTMLCanvasElement;
  readonly #ctx: CanvasRenderingContext2D;
  /** The theme's text colour, once it was read. */
  #colour: string | null = null;
  #dpr = 0;
  #signs: ReturnType<typeof cut> = null;

  constructor(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
    this.#canvas = canvas;
    this.#ctx = ctx;
  }

  size(_width: number, _height: number, dpr: number): void {
    if (dpr === this.#dpr) return;
    this.#dpr = dpr;
    if (this.#colour !== null) this.#signs = cut(dpr, this.#colour);
  }

  restyle(colour: string): void {
    this.#colour = colour;
    this.#signs = cut(this.#dpr || 1, colour);
  }

  paint(field: Field, t: number, alpha: number): void {
    const ctx = this.#ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
    const signs = this.#signs;
    if (!signs) return;
    const { strip, w, h } = signs;
    const dpr = this.#dpr;
    field.draw(
      (sign, x, y, a) => {
        ctx.globalAlpha = a;
        ctx.drawImage(
          strip,
          sign * w,
          0,
          w,
          h,
          Math.round(x * dpr - w / 2),
          Math.round(y * dpr - h / 2),
          w,
          h,
        );
      },
      t,
      alpha,
    );
  }
}

// ---- The GPU: one draw a frame ----

const VERTEX = `#version 300 es
in vec2 corner;
in vec4 sign;
uniform vec2 view;
uniform vec2 tile;
uniform float signs;
out vec2 uv;
out float alpha;
void main() {
  vec2 at = floor(sign.xy - tile * 0.5 + 0.5) + corner * tile;
  gl_Position = vec4(at.x / view.x * 2.0 - 1.0, 1.0 - at.y / view.y * 2.0, 0.0, 1.0);
  uv = vec2((sign.z + corner.x) / signs, corner.y);
  alpha = sign.w;
}`;

const FRAGMENT = `#version 300 es
precision mediump float;
uniform sampler2D strip;
uniform vec3 colour;
in vec2 uv;
in float alpha;
out vec4 ink;
void main() {
  float a = texture(strip, uv).a * alpha;
  ink = vec4(colour * a, a);
}`;

/** A CSS colour as sRGB, 0 to 1 each. */
function rgbOf(colour: string): [number, number, number] {
  const probe = document.createElement('canvas');
  probe.width = probe.height = 1;
  const g = probe.getContext('2d', { willReadFrequently: true });
  if (!g) return [1, 1, 1];
  g.fillStyle = colour;
  g.fillRect(0, 0, 1, 1);
  const [r = 255, gr = 255, b = 255] = g.getImageData(0, 0, 1, 1).data;
  return [r / 255, gr / 255, b / 255];
}

interface GlParts {
  program: WebGLProgram;
  vao: WebGLVertexArrayObject;
  signs: WebGLBuffer;
  texture: WebGLTexture;
  view: WebGLUniformLocation | null;
  tile: WebGLUniformLocation | null;
  count: WebGLUniformLocation | null;
  colour: WebGLUniformLocation | null;
}

class GlPainter implements Painter {
  readonly #gl: WebGL2RenderingContext;
  #parts: GlParts | null;
  #lost = false;
  /** The theme's text colour, once it was read, and as sRGB for the shader. */
  #colour: string | null = null;
  #rgb: [number, number, number] = [1, 1, 1];
  #dpr = 0;
  #tile = { w: 0, h: 0 };
  #view = { w: 1, h: 1 };
  /** x, y (device px), sign, alpha: four numbers a sign. */
  #data = new Float32Array(0);
  /** What the GPU's buffer holds, numbers. */
  #room = 0;

  static make(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, restored: () => void): GlPainter | null {
    const parts = GlPainter.#build(gl);
    return parts ? new GlPainter(canvas, gl, parts, restored) : null;
  }

  private constructor(
    canvas: HTMLCanvasElement,
    gl: WebGL2RenderingContext,
    parts: GlParts,
    restored: () => void,
  ) {
    this.#gl = gl;
    this.#parts = parts;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.#lost = true;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.#parts = GlPainter.#build(gl);
      this.#lost = this.#parts === null;
      this.#room = 0;
      this.#upload();
      restored();
    });
  }

  static #build(gl: WebGL2RenderingContext): GlParts | null {
    const shader = (kind: number, source: string) => {
      const made = gl.createShader(kind);
      if (!made) return null;
      gl.shaderSource(made, source);
      gl.compileShader(made);
      return gl.getShaderParameter(made, gl.COMPILE_STATUS) ? made : null;
    };
    const [vertex, fragment] = [shader(gl.VERTEX_SHADER, VERTEX), shader(gl.FRAGMENT_SHADER, FRAGMENT)];
    const program = gl.createProgram();
    if (!vertex || !fragment || !program) return null;
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    const vao = gl.createVertexArray();
    const quad = gl.createBuffer();
    const signs = gl.createBuffer();
    const texture = gl.createTexture();
    if (!vao || !quad || !signs || !texture) return null;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, signs);
    const sign = gl.getAttribLocation(program, 'sign');
    gl.enableVertexAttribArray(sign);
    gl.vertexAttribPointer(sign, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(sign, 1);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    return {
      program,
      vao,
      signs,
      texture,
      view: gl.getUniformLocation(program, 'view'),
      tile: gl.getUniformLocation(program, 'tile'),
      count: gl.getUniformLocation(program, 'signs'),
      colour: gl.getUniformLocation(program, 'colour'),
    };
  }

  size(width: number, height: number, dpr: number): void {
    this.#view = { w: Math.max(1, width), h: Math.max(1, height) };
    this.#gl.viewport(0, 0, width, height);
    if (dpr === this.#dpr) return;
    this.#dpr = dpr;
    this.#upload();
  }

  restyle(colour: string): void {
    this.#colour = colour;
    this.#rgb = rgbOf(colour);
    this.#upload();
  }

  /** The strip, a texture: only its alpha counts, the colour is the shader's. */
  #upload(): void {
    const [gl, parts, colour] = [this.#gl, this.#parts, this.#colour];
    const signs = colour === null ? null : cut(this.#dpr || 1, colour);
    if (!parts || !signs || this.#lost) return;
    this.#tile = { w: signs.w, h: signs.h };
    gl.bindTexture(gl.TEXTURE_2D, parts.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, signs.strip);
  }

  paint(field: Field, t: number, alpha: number): void {
    const [gl, parts] = [this.#gl, this.#parts];
    if (!parts || this.#lost) return;
    const need = field.cells.length * 4;
    if (this.#data.length < need) this.#data = new Float32Array(need);
    const data = this.#data;
    const dpr = this.#dpr;
    let n = 0;
    field.draw(
      (sign, x, y, a) => {
        data[n] = x * dpr;
        data[n + 1] = y * dpr;
        data[n + 2] = sign;
        data[n + 3] = a;
        n += 4;
      },
      t,
      alpha,
    );
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (n === 0) return;
    gl.useProgram(parts.program);
    gl.bindVertexArray(parts.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, parts.signs);
    if (this.#room < need) {
      gl.bufferData(gl.ARRAY_BUFFER, need * 4, gl.DYNAMIC_DRAW);
      this.#room = need;
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, parts.texture);
    gl.uniform2f(parts.view, this.#view.w, this.#view.h);
    gl.uniform2f(parts.tile, this.#tile.w, this.#tile.h);
    gl.uniform1f(parts.count, SIGNS.length);
    gl.uniform3f(parts.colour, ...this.#rgb);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n / 4);
    gl.bindVertexArray(null);
  }
}
