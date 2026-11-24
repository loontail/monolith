// A model's textures (W5-04): requested by its materials, read beside the model or from
// inside it, checked by their header, decoded within the budget. A texture that cannot be
// used is listed; a colour map then shows a checker, any other map is left out.

import {
  DataTexture,
  NearestFilter,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  type CompressedTexture,
  type Material,
  type Object3D,
} from 'three';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import { imageInfo, MIME, type ImageInfo } from './images';
import { TEXTURES_MAX, TEXTURE_PIXELS_ALL, TEXTURE_PIXELS_MAX, TEXTURE_SIDE_MAX } from './limits';
import type { Siblings } from './refs';
import type { NoteKind } from './wire';

export interface TextureDecoder {
  /** A PNG, JPEG, WebP, GIF or BMP. */
  bitmap(blob: Blob, flipY: boolean): Promise<ImageBitmap>;
  /** Raw RGBA (a TGA). */
  pixels(data: Uint8ClampedArray, width: number, height: number, flipY: boolean): Promise<ImageBitmap>;
  /** A Basis KTX2, for glTF. */
  ktx2(bytes: Uint8Array): Promise<CompressedTexture | Texture>;
}

/** Why an image is not decoded, by its header alone; null when it may be. */
export function refuse(info: ImageInfo | null, used: { count: number; pixels: number }): NoteKind | null {
  if (!info) return 'unsupported';
  const pixels = info.width * info.height;
  if (info.width > TEXTURE_SIDE_MAX || info.height > TEXTURE_SIDE_MAX || pixels > TEXTURE_PIXELS_MAX)
    return 'tooLarge';
  if (used.count >= TEXTURES_MAX || used.pixels + pixels > TEXTURE_PIXELS_ALL) return 'tooLarge';
  return null;
}

export function checker(): DataTexture {
  const n = 8;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++)
      data.set((x + y) % 2 ? [190, 60, 190, 255] : [40, 40, 40, 255], (y * n + x) * 4);
  }
  const t = new DataTexture(data, n, n);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = NearestFilter;
  t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

type State = 'pending' | 'ok' | 'failed';

/** Where a requested texture's bytes come from; null when it was noted as not found. */
export type Bytes = () => Promise<Uint8Array | null>;

export class TextureSet {
  readonly used = { count: 0, pixels: 0 };
  readonly #decoder: TextureDecoder;
  readonly #siblings: Siblings;
  readonly #state = new Map<Texture['source'], State>();
  readonly #work: Promise<void>[] = [];
  #checker: DataTexture | null = null;

  constructor(decoder: TextureDecoder, siblings: Siblings) {
    this.#decoder = decoder;
    this.#siblings = siblings;
  }

  /**
   * A texture whose image arrives later (`settle`): what MTLLoader, FBXLoader and the 3MF
   * reader put into their materials. Their images start at the bottom row.
   */
  later(name: string, bytes: Bytes): Texture {
    const texture = new Texture();
    this.#state.set(texture.source, 'pending');
    this.#work.push(this.#fill(texture, name, bytes));
    return texture;
  }

  async #fill(texture: Texture, name: string, bytes: Bytes): Promise<void> {
    try {
      const image = await this.image(name, await bytes(), true);
      if (image && !('isTexture' in image)) {
        texture.image = image;
        this.#state.set(texture.source, 'ok');
        return;
      }
    } catch {
      this.#siblings.note('damaged', name);
    }
    this.#state.set(texture.source, 'failed');
  }

  /** Decodes one image within the budget, or null (noted). */
  async image(
    name: string,
    bytes: Uint8Array | null,
    flipY: boolean,
    ktx2 = false,
  ): Promise<ImageBitmap | CompressedTexture | Texture | null> {
    if (!bytes) return null;
    const info = imageInfo(bytes, name);
    const why = refuse(info, this.used);
    if (why || !info || (info.kind === 'ktx2' && !ktx2)) {
      this.#siblings.note(why ?? 'unsupported', name);
      return null;
    }
    // Counted before decoding: several decode at once.
    this.used.count += 1;
    this.used.pixels += info.width * info.height;
    try {
      if (info.kind === 'ktx2') return await this.#decoder.ktx2(bytes);
      if (info.kind === 'tga') {
        const buffer = bytes.slice().buffer;
        const tga = new TGALoader().parse(buffer) as unknown as {
          data: Uint8Array;
          width: number;
          height: number;
        };
        return await this.#decoder.pixels(new Uint8ClampedArray(tga.data), tga.width, tga.height, flipY);
      }
      return await this.#decoder.bitmap(new Blob([bytes.slice()], { type: MIME[info.kind] }), flipY);
    } catch {
      this.used.count -= 1;
      this.used.pixels -= info.width * info.height;
      this.#siblings.note('damaged', name);
      return null;
    }
  }

  /** The texture a glTF gets for an image that could not be used (`finish` handles it). */
  failed(): Texture {
    const texture = new Texture();
    this.#state.set(texture.source, 'failed');
    return texture;
  }

  async settle(): Promise<void> {
    // Work may add work (a material's second map).
    for (let i = 0; i < this.#work.length; i++) await this.#work[i];
  }

  /** Puts the decoded images into every material under `root`. */
  finish(root: Object3D): void {
    const seen = new Set<Material>();
    root.traverse((o) => {
      const m = (o as { material?: Material | Material[] }).material;
      for (const material of Array.isArray(m) ? m : m ? [m] : []) {
        if (seen.has(material)) continue;
        seen.add(material);
        this.#material(material as Material & Record<string, unknown>);
      }
    });
  }

  #material(material: Material & Record<string, unknown>): void {
    for (const key of Object.keys(material)) {
      const value = material[key];
      if (!(value instanceof Texture)) continue;
      const state = this.#state.get(value.source);
      if (state === undefined) {
        // An empty placeholder of a loader's own (FBXLoader's "undefined filename").
        if (!value.image) material[key] = null;
        continue;
      }
      if (state === 'ok') {
        value.flipY = false;
        value.needsUpdate = true;
        continue;
      }
      if (key === 'map') {
        this.#checker ??= checker();
        material[key] = this.#checker;
      } else {
        material[key] = null;
      }
      material.needsUpdate = true;
    }
  }
}
