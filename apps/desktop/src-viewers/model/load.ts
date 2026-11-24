// Opens a model file (W5-04): its format, its loader, its textures, the check. Everything here
// runs in the model's own worker, which the page ends when it takes too long.

import type { Object3D } from 'three';
import type { ModelFormat, ModelUp } from '../../src/lib/viewers/protocol';
import { checkModel, type Summary } from './check';
import { load3mf } from './formats/threemf';
import { loadFbx } from './formats/fbx';
import { loadGltf, type DracoDecoder } from './formats/gltf';
import { loadObj, loadPly, loadStl } from './formats/mesh';
import { ModelError, invalid } from './limits';
import { Siblings } from './refs';
import { formatOf } from './sniff';
import { TextureSet, type TextureDecoder } from './textures';
import type { Note } from './wire';

export interface LoadHost {
  /** A file beside the model, through the parent; null when there is none. */
  ask(path: string): Promise<ArrayBuffer | null>;
  decoder: TextureDecoder;
  draco: DracoDecoder;
}

export interface Loaded {
  root: Object3D;
  format: ModelFormat;
  metersPerUnit: number | null;
  /** The axis that is up in this format's files. */
  up: ModelUp;
  summary: Summary;
  notes: Note[];
}

/** What an exception from a loader means: our own say it; any other is a damaged file. */
export function asModelError(e: unknown): ModelError {
  if (e instanceof ModelError) return e;
  return invalid(e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 200) : 'damaged');
}

export async function loadModel(name: string, bytes: Uint8Array, host: LoadHost): Promise<Loaded> {
  const format = formatOf(name, bytes);
  const siblings = new Siblings((path) => host.ask(path));
  const textures = new TextureSet(host.decoder, siblings);
  let root: Object3D;
  let metersPerUnit: number | null = null;
  let up: ModelUp = 'y';
  switch (format) {
    case 'glb':
    case 'gltf':
      root = await loadGltf(bytes, { siblings, textures, draco: host.draco });
      metersPerUnit = 1;
      break;
    case 'obj':
      root = await loadObj(bytes, siblings, textures);
      break;
    case 'stl':
      root = loadStl(bytes);
      up = 'z';
      break;
    case 'ply':
      root = loadPly(bytes);
      break;
    case 'fbx': {
      const stem = name.replace(/\.[^.]*$/u, '');
      const made = loadFbx(bytes, stem, siblings, textures);
      root = made.root;
      metersPerUnit = made.metersPerUnit;
      break;
    }
    case '3mf': {
      const made = load3mf(bytes, textures);
      root = made.root;
      metersPerUnit = made.metersPerUnit;
      up = 'z';
      break;
    }
  }
  await textures.settle();
  textures.finish(root);
  const summary = checkModel(root);
  return { root, format, metersPerUnit, up, summary, notes: siblings.notes };
}
