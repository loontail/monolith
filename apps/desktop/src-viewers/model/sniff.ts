// Which format a model file is (W5-04): its first bytes where they say so, else its name.

import type { ModelFormat } from '../../src/lib/viewers/protocol';
import { ModelError, invalid } from './limits';

const BY_EXT: Readonly<Record<string, ModelFormat>> = {
  glb: 'glb',
  vrm: 'glb',
  gltf: 'gltf',
  obj: 'obj',
  stl: 'stl',
  ply: 'ply',
  fbx: 'fbx',
  '3mf': '3mf',
};

export function ascii(bytes: Uint8Array, start: number, end: number): string {
  let s = '';
  const to = Math.min(end, bytes.length);
  for (let i = start; i < to; i++) s += String.fromCharCode(bytes[i] ?? 0);
  return s;
}

/** A NUL in the first 8 KiB: not a text. */
export function looksBinary(bytes: Uint8Array): boolean {
  return bytes.subarray(0, 8192).includes(0);
}

/**
 * The format, or a ModelError: the name decides, and a file whose first bytes contradict it
 * is refused rather than handed to a parser of another format. `.obj` is also the name of a
 * compiler's object file, which holds NULs.
 */
export function formatOf(name: string, bytes: Uint8Array): ModelFormat {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  const format = BY_EXT[ext];
  if (!format) throw new ModelError('unsupported', 'not a 3D format shown here');
  if (bytes.length === 0) throw invalid('an empty file');
  const head = ascii(bytes, 0, 32);
  // A .gltf that is a GLB, or the other way round, opens as what it is.
  if (format === 'glb' || format === 'gltf') {
    if (head.startsWith('glTF')) return 'glb';
    if (format === 'glb' || looksBinary(bytes)) throw invalid('no glTF header');
    return 'gltf';
  }
  if (format === 'ply' && !/^ply\s/u.test(head)) throw invalid('no PLY header');
  if (format === '3mf' && !head.startsWith('PK')) throw invalid('not a ZIP package');
  if (format === 'obj' && looksBinary(bytes)) throw invalid('not a Wavefront OBJ text');
  return format;
}

export function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}
