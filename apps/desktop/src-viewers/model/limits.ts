// What a 3D model may cost (W5-04; ide-program §2.8; ADR 0022): the caps the model page
// holds before it parses, while it parses and before it draws. A model over a cap is refused
// with the cap and the model's own number, never shown in part, except textures: a refused
// texture leaves its material without it and is listed.
//
// The file's own size is the parent's check (MODEL_MAX in protocol.ts): it warns above
// 200 MB and refuses above 1 GB before anything is read.

import type { DocError, LimitWhat } from '../../src/lib/viewers/protocol';

const MIB = 1024 * 1024;

/** A format parsed as one text (OBJ, MTL, ASCII STL, PLY and FBX): V8 strings end at 512 Mi. */
export const TEXT_MAX = 256 * MIB;
/** A glTF's JSON. */
export const JSON_MAX = 64 * MIB;
/** Bytes one archive part or compressed array may inflate to, and all of one file's. */
export const INFLATE_ONE_MAX = 256 * MIB;
export const INFLATE_ALL_MAX = 512 * MIB;
/** Bytes a glTF may ask to allocate that its buffers do not hold (empty, sparse, meshopt). */
export const ALLOC_MAX = 512 * MIB;

/** Drawn per frame, counting every instance. */
export const TRIANGLES_MAX = 5_000_000;
export const POINTS_MAX = 10_000_000;
/** Held once, whatever the instances. */
export const VERTICES_MAX = 15_000_000;
/** Draw calls. */
export const OBJECTS_MAX = 20_000;
/** Scene nodes, drawn or not, and how deep they nest (three walks them recursively). */
export const NODES_MAX = 100_000;
export const DEPTH_MAX = 512;
export const MATERIALS_MAX = 4096;

export const TEXTURES_MAX = 256;
export const TEXTURE_SIDE_MAX = 8192;
/** One texture's pixels, and all of a model's (RGBA: 4 bytes each, a third more with mips). */
export const TEXTURE_PIXELS_MAX = 2 ** 26;
export const TEXTURE_PIXELS_ALL = 2 ** 27;
/** Sibling files one model may ask for (the parent has its own cap). */
export const SIBLINGS_MAX = 256;

/** A coordinate above this is no position: it and its triangles are left out. */
export const COORD_MAX = 1e15;

/** How long a model may take to open: 30 s, and 1 s more per 2 MB, at most 3 minutes. */
export function openLimitMs(size: number): number {
  return Math.min(180_000, 30_000 + (size / (2 * MIB)) * 1000);
}

/** Why a model is not shown. */
export class ModelError extends Error {
  readonly kind: DocError;
  readonly limit: { what: LimitWhat; value: number; cap: number } | null;

  constructor(kind: DocError, message: string, limit: ModelError['limit'] = null) {
    super(message);
    this.name = 'ModelError';
    this.kind = kind;
    this.limit = limit;
  }
}

export function invalid(message: string): ModelError {
  return new ModelError('invalid', message);
}

export function over(what: LimitWhat, value: number, cap: number): ModelError {
  return new ModelError('tooComplex', `${what}: ${value} of at most ${cap}`, { what, value, cap });
}

/** Throws when `value` is over `cap` (or is no finite count at all). */
export function atMost(what: LimitWhat, value: number, cap: number): void {
  if (!(value <= cap)) throw over(what, Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER, cap);
}
