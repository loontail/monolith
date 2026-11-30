// The messages between the model page (main.ts) and its worker (worker.ts). Both are
// ours and of one build, so these are plain types; what crosses the frame's border is the
// schema of protocol.ts.

import type {
  Command,
  DocError,
  LimitWhat,
  ModelBackground,
  ModelFormat,
  ModelUp,
  Theme,
} from '../../src/lib/viewers/protocol';
import type { SceneTones } from './tones';

export interface ModelStats {
  format: ModelFormat;
  triangles: number;
  vertices: number;
  points: number;
  meshes: number;
  materials: number;
  textures: number;
  /** The size in the file's own axes and units. */
  size: [number, number, number];
  /** Metres per unit, when the format says. */
  metersPerUnit: number | null;
  /** The grid's step, in the file's units (0: no grid). */
  grid: number;
  /** Textures and files that were not used (`notes` names them). */
  noted: number;
  /** Triangles left out: bad indices or coordinates. */
  dropped: number;
}

export interface ModelViewState {
  wireframe: boolean;
  grid: boolean;
  axes: boolean;
  background: ModelBackground;
  up: ModelUp;
}

/** Why a texture or a sibling file was not used. */
export type NoteKind = 'missing' | 'remote' | 'tooLarge' | 'unsupported' | 'damaged';

export interface Note {
  kind: NoteKind;
  name: string;
}

export type ToWorker =
  | {
      type: 'open';
      canvas: OffscreenCanvas;
      width: number;
      height: number;
      dpr: number;
      theme: Theme;
      /** The scene's colours, from the page's tokens. */
      tones: SceneTones;
      name: string;
      size: number;
      data: ArrayBuffer | null;
      url: string | null;
    }
  | { type: 'resource'; req: number; data: ArrayBuffer | null }
  | { type: 'resize'; width: number; height: number; dpr: number }
  | { type: 'theme'; theme: Theme; tones: SceneTones }
  | { type: 'command'; command: Command }
  /** A drag of `dx`, `dy` CSS pixels. */
  | { type: 'orbit'; dx: number; dy: number }
  | { type: 'pan'; dx: number; dy: number }
  | { type: 'dolly'; factor: number };

export type FromWorker =
  | { type: 'resource'; req: number; path: string }
  | { type: 'notes'; notes: Note[] }
  | { type: 'model'; stats: ModelStats }
  | { type: 'view'; view: ModelViewState }
  /** Where the camera looks from (radians). */
  | { type: 'camera'; theta: number; phi: number }
  | { type: 'shown' }
  | {
      type: 'failed';
      error: DocError;
      limit: { what: LimitWhat; value: number; cap: number } | null;
    };
