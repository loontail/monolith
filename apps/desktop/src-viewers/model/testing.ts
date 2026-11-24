// What the model page's tests load with (W5-04): the real loaders, textures decoded to their
// size only, and files beside the model from a table.

import { DataTexture, type BufferGeometry } from 'three';
import { imageInfo } from './images';
import { resetInflateBudget } from './inflate';
import { loadModel, type LoadHost, type Loaded } from './load';

export interface Asked {
  files: string[];
  images: { width: number; height: number; flipY: boolean }[];
}

export async function load(
  name: string,
  data: Uint8Array,
  beside: Record<string, Uint8Array> = {},
  draco?: LoadHost['draco'],
): Promise<Loaded & { asked: Asked }> {
  resetInflateBudget();
  const asked: Asked = { files: [], images: [] };
  const bitmap = (width: number, height: number, flipY: boolean) => {
    asked.images.push({ width, height, flipY });
    return { width, height, close: () => {} } as unknown as ImageBitmap;
  };
  const host: LoadHost = {
    ask: (path) => {
      asked.files.push(path);
      const found = beside[path];
      return Promise.resolve(found ? new Uint8Array(found).buffer : null);
    },
    draco: draco ?? { decode: () => Promise.reject<BufferGeometry>(new Error('no Draco here')) },
    decoder: {
      bitmap: async (blob, flipY) => {
        const info = imageInfo(new Uint8Array(await blob.arrayBuffer()), '');
        return bitmap(info?.width ?? 0, info?.height ?? 0, flipY);
      },
      pixels: (_data, width, height, flipY) => Promise.resolve(bitmap(width, height, flipY)),
      ktx2: (bytes) => {
        const info = imageInfo(bytes, '');
        return Promise.resolve(new DataTexture(new Uint8Array(4), info?.width ?? 1, info?.height ?? 1));
      },
    },
  };
  // A copy that starts at 0 of its own buffer, as the page's transferred bytes do.
  return { ...(await loadModel(name, new Uint8Array(data), host)), asked };
}
