// What an image's first bytes say (W5-04): its type and its size, read before it is decoded,
// so a small file that decodes to gigabytes is refused by its header. Types not listed here
// are not decoded.

import { ascii } from './sniff';

export type ImageKind = 'png' | 'jpeg' | 'webp' | 'gif' | 'bmp' | 'tga' | 'ktx2';

export interface ImageInfo {
  kind: ImageKind;
  width: number;
  height: number;
}

export const MIME: Readonly<Record<ImageKind, string>> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tga: 'image/x-tga',
  ktx2: 'image/ktx2',
};

function jpeg(v: DataView): { width: number; height: number } | null {
  let at = 2;
  while (at + 9 < v.byteLength) {
    if (v.getUint8(at) !== 0xff) return null;
    const marker = v.getUint8(at + 1);
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // SOF0 … SOF15, without DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return { height: v.getUint16(at + 5), width: v.getUint16(at + 7) };
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) at += 2;
    else {
      const length = v.getUint16(at + 2);
      if (length < 2) return null;
      at += 2 + length;
    }
  }
  return null;
}

function webp(v: DataView, b: Uint8Array): { width: number; height: number } | null {
  const chunk = ascii(b, 12, 16);
  if (chunk === 'VP8X')
    return {
      width: 1 + (v.getUint8(24) | (v.getUint8(25) << 8) | (v.getUint8(26) << 16)),
      height: 1 + (v.getUint8(27) | (v.getUint8(28) << 8) | (v.getUint8(29) << 16)),
    };
  if (chunk === 'VP8L') {
    const bits = v.getUint32(21, true);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
  }
  if (chunk === 'VP8 ')
    return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
  return null;
}

const KTX2 = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];

/** The type and size, or null for anything else. `name` is asked only for TGA (no magic). */
export function imageInfo(b: Uint8Array, name: string): ImageInfo | null {
  if (b.length < 32) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const found = (kind: ImageKind, size: { width: number; height: number } | null): ImageInfo | null =>
    size && size.width > 0 && size.height > 0 ? { kind, ...size } : null;
  if (v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a)
    return found('png', { width: v.getUint32(16), height: v.getUint32(20) });
  if (v.getUint16(0) === 0xffd8) return found('jpeg', jpeg(v));
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return found('webp', webp(v, b));
  if (ascii(b, 0, 4) === 'GIF8')
    return found('gif', { width: v.getUint16(6, true), height: v.getUint16(8, true) });
  if (ascii(b, 0, 2) === 'BM') {
    const core = v.getUint32(14, true) === 12;
    return found(
      'bmp',
      core
        ? { width: v.getUint16(18, true), height: v.getUint16(20, true) }
        : { width: Math.abs(v.getInt32(18, true)), height: Math.abs(v.getInt32(22, true)) },
    );
  }
  if (KTX2.every((x, i) => b[i] === x))
    return found('ktx2', { width: v.getUint32(20, true), height: Math.max(1, v.getUint32(24, true)) });
  if (/\.tga$/iu.test(name) && [1, 2, 3, 9, 10, 11].includes(v.getUint8(2)))
    return found('tga', { width: v.getUint16(12, true), height: v.getUint16(14, true) });
  return null;
}

/** The bytes of a `data:` address, or null when it is not one. */
export function dataUri(uri: string): Uint8Array | null {
  const comma = uri.indexOf(',');
  if (!/^data:/iu.test(uri) || comma < 0) return null;
  const head = uri.slice(5, comma);
  const body = uri.slice(comma + 1);
  try {
    if (/;\s*base64\s*$/iu.test(head)) {
      const raw = atob(body);
      const out = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
      return out;
    }
    return new TextEncoder().encode(decodeURIComponent(body));
  } catch {
    return null;
  }
}
