// KHR_texture_basisu (W5-04): Basis Universal KTX2 textures, transcoded in the model's own
// worker by the bundled wasm (three's examples/jsm/libs/basis, Apache-2.0) into what the
// graphics card reads (BC7, else BC1 or BC3, else plain pixels). three's KTX2Loader would
// make workers from blobs, which the page's policy forbids.

import {
  CompressedTexture,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RGBA_BPTC_Format,
  RGBA_S3TC_DXT1_Format,
  RGBA_S3TC_DXT5_Format,
  UnsignedByteType,
  type CompressedPixelFormat,
  type Texture,
} from 'three';
import { TEXTURE_PIXELS_MAX, TEXTURE_SIDE_MAX, invalid } from './limits';

interface Ktx2File {
  isValid(): boolean;
  isUASTC(): boolean;
  isETC1S(): boolean;
  getWidth(): number;
  getHeight(): number;
  getLayers(): number;
  getFaces(): number;
  getLevels(): number;
  getHasAlpha(): boolean;
  startTranscoding(): boolean;
  getImageLevelInfo(
    level: number,
    layer: number,
    face: number,
  ): { origWidth: number; origHeight: number; width: number; height: number };
  getImageTranscodedSizeInBytes(level: number, layer: number, face: number, format: number): number;
  transcodeImage(
    out: Uint8Array,
    level: number,
    layer: number,
    face: number,
    format: number,
    flags: number,
    channel0: number,
    channel1: number,
  ): boolean;
  close(): void;
  delete(): void;
}

export interface BasisModule {
  wasmBinary: ArrayBuffer;
  onRuntimeInitialized: () => void;
  initializeBasis?: () => void;
  KTX2File?: new (data: Uint8Array) => Ktx2File;
}

/** basis_universal's transcoder formats. */
const BC1 = 2;
const BC3 = 3;
const BC7 = 7;
const RGBA32 = 13;

export interface Compression {
  bptc: boolean;
  s3tc: boolean;
}

/** Starts the transcoder from its wasm. */
export async function startBasis(wasmBinary: ArrayBuffer): Promise<BasisModule> {
  const { default: factory } = await import('three/examples/jsm/libs/basis/basis_transcoder.js');
  return new Promise((resolve, reject) => {
    const module: BasisModule = {
      wasmBinary,
      onRuntimeInitialized: () => {
        module.initializeBasis?.();
        resolve(module);
      },
    };
    // It throws, or the promise it returns fails, when the wasm cannot start.
    Promise.resolve()
      .then(() => factory(module))
      .catch(reject);
  });
}

async function bundled(): Promise<BasisModule> {
  const { default: url } = await import('three/examples/jsm/libs/basis/basis_transcoder.wasm?url');
  return startBasis(await (await fetch(url)).arrayBuffer());
}

export class Ktx2 {
  readonly #support: Compression;
  readonly #start: () => Promise<BasisModule>;
  #module: Promise<BasisModule> | null = null;

  constructor(support: Compression, start: () => Promise<BasisModule> = bundled) {
    this.#support = support;
    this.#start = start;
  }

  async texture(bytes: Uint8Array): Promise<CompressedTexture | Texture> {
    this.#module ??= this.#start();
    const { KTX2File } = await this.#module;
    if (!KTX2File) throw invalid('no KTX2 support');
    const file = new KTX2File(bytes);
    try {
      return this.#transcode(file);
    } finally {
      file.close();
      file.delete();
    }
  }

  #transcode(file: Ktx2File): CompressedTexture | Texture {
    if (!file.isValid() || !(file.isUASTC() || file.isETC1S())) throw invalid('a KTX2 without Basis data');
    const width = file.getWidth();
    const height = file.getHeight();
    const levels = file.getLevels();
    if (!width || !height || levels < 1 || levels > 16) throw invalid('a KTX2 size');
    // The file's own numbers once more: the transcoder allocates by them.
    if (width > TEXTURE_SIDE_MAX || height > TEXTURE_SIDE_MAX || width * height > TEXTURE_PIXELS_MAX)
      throw invalid('a KTX2 size');
    if (file.getFaces() > 1 || file.getLayers() > 1) throw invalid('a KTX2 cube or array');
    const alpha = file.getHasAlpha();
    // Block formats need whole blocks in WebGL.
    const blocks = width % 4 === 0 && height % 4 === 0;
    const { bptc, s3tc } = this.#support;
    let format = RGBA32;
    let gpu: CompressedPixelFormat | null = null;
    if (blocks && bptc) [format, gpu] = [BC7, RGBA_BPTC_Format];
    else if (blocks && s3tc)
      [format, gpu] = alpha ? [BC3, RGBA_S3TC_DXT5_Format] : [BC1, RGBA_S3TC_DXT1_Format];
    if (!file.startTranscoding()) throw invalid('KTX2 data');
    const mipmaps: { data: Uint8Array<ArrayBuffer>; width: number; height: number }[] = [];
    const count = gpu === null ? 1 : levels;
    for (let level = 0; level < count; level++) {
      const info = file.getImageLevelInfo(level, 0, 0);
      const data = new Uint8Array(file.getImageTranscodedSizeInBytes(level, 0, 0, format));
      if (!file.transcodeImage(data, level, 0, 0, format, 0, -1, -1)) throw invalid('KTX2 data');
      mipmaps.push({ data, width: info.origWidth, height: info.origHeight });
    }
    const first = mipmaps[0];
    if (!first) throw invalid('KTX2 data');
    if (gpu === null) {
      const t = new DataTexture(first.data, first.width, first.height, RGBAFormat, UnsignedByteType);
      t.generateMipmaps = true;
      return t;
    }
    const t = new CompressedTexture(mipmaps, width, height, gpu, UnsignedByteType);
    t.minFilter = mipmaps.length === 1 ? LinearFilter : LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = false;
    return t;
  }
}
