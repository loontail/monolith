// The viewer frames' message schema. Shared by the UI (the
// parent, $lib/viewers/frames) and the pages in src-viewers/, which import this file by path,
// so both sides parse with the same code. No imports: the viewer build bundles it alone.
//
// Rules on both sides:
// - every message carries `v: 1`; anything else is dropped;
// - the receiver checks `event.source` and `event.origin` before parsing (the parent: the
//   frame's own window and the view origin; a frame: its parent and that parent's origin);
// - strings, numbers and buffers have caps; unknown types and fields are dropped;
// - the parent never renders a string from a frame as HTML, and never acts on a frame
//   message by itself: a link only opens the link dialog (the user confirms), a resource
//   request is a read inside the same root through the guard.

export const PROTOCOL_VERSION = 1;
export const VIEW_ORIGIN = 'http://monolith-view.localhost';

export type ViewerPage = 'pdf' | 'html' | 'model';
export const PAGES: readonly ViewerPage[] = ['pdf', 'html', 'model'];
export const PAGE_URL: Readonly<Record<ViewerPage, string>> = {
  pdf: `${VIEW_ORIGIN}/pdf/`,
  html: `${VIEW_ORIGIN}/html/`,
  model: `${VIEW_ORIGIN}/model/`,
};

const MIB = 1024 * 1024;
/** Above this a PDF goes to its frame as a capability URL instead of bytes (the
 * reason is peak memory, since a transfer is a cross-process copy). */
export const TRANSFER_MAX = 64 * MIB;
/** A frame refuses a transferred buffer above this. */
export const BUFFER_CAP = 256 * MIB;
/** An HTML document above this is not shown. */
export const HTML_MAX = 16 * MIB;
/** One resource of an HTML document (an image, a style sheet, a font). */
export const RESOURCE_MAX = 16 * MIB;
/** Resources one HTML document may ask for. */
export const RESOURCE_COUNT_MAX = 256;
/** A 3D model above this is asked about first, and above MODEL_MAX refused. */
export const MODEL_WARN = 200 * MIB;
export const MODEL_MAX = 1024 * MIB;
/** One sibling file of a model (a buffer, a texture), and all of one model's. */
export const MODEL_RESOURCE_MAX = BUFFER_CAP;
export const MODEL_RESOURCES_ALL = 512 * MIB;
export const TEXT_MAX = 2048;
export const NAME_MAX = 255;
export const PAGES_MAX = 100_000;

export type Theme = 'dark' | 'light';
/** What the dark theme is drawn in (`DARK_PALETTES` of lib/theme.svelte.ts, the same list). */
export const DARK_PALETTES = ['zinc', 'ember', 'midnight', 'dusk', 'pine', 'indigo', 'contrast'] as const;
export type DarkPalette = (typeof DARK_PALETTES)[number];

/** Where a document was: restored when its frame is made again. */
export interface ViewState {
  page: number;
  /** pdf.js's scale value: a number, or `page-width`, `page-fit`, `auto`. */
  scale: string;
}

export type ZoomTo = 'in' | 'out' | 'page-width' | 'page-fit' | 'auto' | number;

export type ModelFormat = 'glb' | 'gltf' | 'obj' | 'stl' | 'ply' | 'fbx' | '3mf';
export type ModelBackground = 'theme' | 'light' | 'dark';
export type ModelUp = 'y' | 'z';
/** What a model has too much of. */
export type LimitWhat = 'triangles' | 'points' | 'vertices' | 'objects' | 'materials' | 'bytes' | 'depth';
const LIMITS: readonly LimitWhat[] = [
  'triangles',
  'points',
  'vertices',
  'objects',
  'materials',
  'bytes',
  'depth',
];

export type Command =
  | { name: 'zoom'; to: ZoomTo }
  | { name: 'page'; page: number }
  | { name: 'find'; query: string; previous: boolean; again: boolean }
  | { name: 'findClose' }
  | { name: 'thumbs'; show: boolean }
  | { name: 'rotate' }
  // The 3D model page.
  | { name: 'fit' }
  | { name: 'wireframe'; on: boolean }
  | { name: 'grid'; on: boolean }
  | { name: 'axes'; on: boolean }
  | { name: 'background'; to: ModelBackground }
  | { name: 'up'; axis: ModelUp }
  | { name: 'notes'; show: boolean }
  /** Looks at the model from a face, an edge or a corner of the view cube: each of -1, 0 or 1. */
  | { name: 'view'; x: number; y: number; z: number };

/** Parent to frame. */
export type ToFrame =
  | {
      v: 1;
      type: 'open';
      doc: number;
      name: string;
      size: number;
      theme: Theme;
      palette: DarkPalette;
      state: ViewState | null;
      /** The bytes (transferred), or for a PDF above TRANSFER_MAX a capability URL. */
      data: ArrayBuffer | null;
      url: string | null;
    }
  | { v: 1; type: 'command'; doc: number; command: Command }
  | { v: 1; type: 'password'; doc: number; password: string }
  | { v: 1; type: 'resource'; doc: number; req: number; mime: string; data: ArrayBuffer | null }
  | { v: 1; type: 'theme'; theme: Theme; palette: DarkPalette }
  | { v: 1; type: 'reset' };

export type DocStatus = 'loading' | 'shown' | 'failed' | 'needPassword' | 'wrongPassword';
export type DocError =
  | 'invalid'
  | 'tooLarge'
  | 'unreadable'
  | 'render'
  // The 3D model page: over a cap, nothing to draw, not a format shown here, no
  // WebGL, or not opened in time.
  | 'tooComplex'
  | 'empty'
  | 'unsupported'
  | 'noWebgl'
  | 'timeout';
const DOC_ERRORS: readonly DocError[] = [
  'invalid',
  'tooLarge',
  'unreadable',
  'render',
  'tooComplex',
  'empty',
  'unsupported',
  'noWebgl',
  'timeout',
];
export type FindResult = 'found' | 'notFound' | 'wrapped' | 'pending';

/** Frame to parent. */
export type FromFrame =
  | { v: 1; type: 'ready'; page: ViewerPage }
  | { v: 1; type: 'received'; doc: number; bytes: number }
  | { v: 1; type: 'status'; doc: number; status: DocStatus; error: DocError | null }
  | {
      v: 1;
      type: 'view';
      doc: number;
      page: number;
      pages: number;
      scale: string;
      /** The scale as a percentage, for the toolbar. */
      percent: number;
      thumbs: boolean;
    }
  | { v: 1; type: 'find'; doc: number; result: FindResult; current: number; total: number }
  | { v: 1; type: 'info'; doc: number; loaded: number; blocked: number; removed: number }
  | { v: 1; type: 'link'; doc: number; url: string }
  | { v: 1; type: 'resource'; doc: number; req: number; path: string }
  | {
      v: 1;
      type: 'model';
      doc: number;
      format: ModelFormat;
      /** Drawn, counting every instance. */
      triangles: number;
      vertices: number;
      points: number;
      meshes: number;
      materials: number;
      textures: number;
      /** In the file's own axes and units. */
      size: [number, number, number];
      /** Metres per unit, when the format says. */
      metersPerUnit: number | null;
      /** The grid's step in the file's units; 0 for none. */
      grid: number;
      /** Textures and files that were not used; the frame lists them itself. */
      noted: number;
      /** Triangles left out for bad indices or coordinates. */
      dropped: number;
    }
  | {
      v: 1;
      type: 'modelView';
      doc: number;
      wireframe: boolean;
      grid: boolean;
      axes: boolean;
      background: ModelBackground;
      up: ModelUp;
      notes: boolean;
    }
  /**
   * Where the camera looks from, for the view cube: `theta` around the up axis from the front
   * towards the right, `phi` down from straight above, in radians.
   */
  | { v: 1; type: 'camera'; doc: number; theta: number; phi: number }
  | { v: 1; type: 'limit'; doc: number; what: LimitWhat; value: number; cap: number }
  | { v: 1; type: 'shortcut'; key: 'find' | 'escape' };

// ---------------------------------------------------------------------------------------
// Parsing: total functions from `unknown`; null for anything off-schema.

type Obj = Record<string, unknown>;

function obj(x: unknown): Obj | null {
  return typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as Obj) : null;
}

function int(x: unknown, min: number, max: number): number | null {
  return typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max ? x : null;
}

function num(x: unknown, min: number, max: number): number | null {
  return typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max ? x : null;
}

function str(x: unknown, max = TEXT_MAX): string | null {
  return typeof x === 'string' && x.length <= max ? x : null;
}

function bool(x: unknown): boolean | null {
  return typeof x === 'boolean' ? x : null;
}

function oneOf<T extends string>(x: unknown, values: readonly T[]): T | null {
  return typeof x === 'string' && (values as readonly string[]).includes(x) ? (x as T) : null;
}

const DOC_MAX = 2 ** 31;
const doc = (m: Obj) => int(m.doc, 0, DOC_MAX);

function buffer(x: unknown, cap: number): ArrayBuffer | null | undefined {
  if (x === null) return null;
  if (x instanceof ArrayBuffer && x.byteLength <= cap) return x;
  return undefined;
}

function scaleValue(x: unknown): string | null {
  const s = str(x, 32);
  if (s === null) return null;
  if (s === 'page-width' || s === 'page-fit' || s === 'auto' || s === 'page-actual') return s;
  const n = Number(s);
  return s !== '' && Number.isFinite(n) && n > 0 && n <= 64 ? s : null;
}

function viewState(x: unknown): ViewState | null | undefined {
  if (x === null) return null;
  const m = obj(x);
  if (!m) return undefined;
  const page = int(m.page, 1, PAGES_MAX);
  const scale = scaleValue(m.scale);
  return page !== null && scale !== null ? { page, scale } : undefined;
}

/** A capability URL as `fs_capability_url` makes it, and nothing else. */
export function isCapabilityUrl(x: unknown): x is string {
  return typeof x === 'string' && /^http:\/\/monolith-fs\.localhost\/c\/[A-Za-z0-9_-]{16,128}$/u.test(x);
}

function command(x: unknown): Command | null {
  const m = obj(x);
  if (!m) return null;
  switch (m.name) {
    case 'zoom': {
      const to = oneOf(m.to, ['in', 'out', 'page-width', 'page-fit', 'auto'] as const) ?? num(m.to, 0.05, 16);
      return to === null ? null : { name: 'zoom', to };
    }
    case 'page': {
      const page = int(m.page, 1, PAGES_MAX);
      return page === null ? null : { name: 'page', page };
    }
    case 'find': {
      const query = str(m.query, 512);
      const previous = bool(m.previous);
      const again = bool(m.again);
      return query === null || previous === null || again === null
        ? null
        : { name: 'find', query, previous, again };
    }
    case 'findClose':
      return { name: 'findClose' };
    case 'thumbs': {
      const show = bool(m.show);
      return show === null ? null : { name: 'thumbs', show };
    }
    case 'rotate':
      return { name: 'rotate' };
    case 'fit':
      return { name: 'fit' };
    case 'wireframe':
    case 'grid':
    case 'axes': {
      const on = bool(m.on);
      return on === null ? null : { name: m.name, on };
    }
    case 'background': {
      const to = oneOf(m.to, ['theme', 'light', 'dark'] as const);
      return to === null ? null : { name: 'background', to };
    }
    case 'up': {
      const axis = oneOf(m.axis, ['y', 'z'] as const);
      return axis === null ? null : { name: 'up', axis };
    }
    case 'notes': {
      const show = bool(m.show);
      return show === null ? null : { name: 'notes', show };
    }
    case 'view': {
      const x = int(m.x, -1, 1);
      const y = int(m.y, -1, 1);
      const z = int(m.z, -1, 1);
      if (x === null || y === null || z === null || (x === 0 && y === 0 && z === 0)) return null;
      return { name: 'view', x, y, z };
    }
    default:
      return null;
  }
}

/** What a frame accepts from its parent (after the source and origin checks). */
export function parseToFrame(data: unknown): ToFrame | null {
  const m = obj(data);
  if (!m || m.v !== PROTOCOL_VERSION) return null;
  switch (m.type) {
    case 'open': {
      const d = doc(m);
      const name = str(m.name, NAME_MAX);
      const size = int(m.size, 0, Number.MAX_SAFE_INTEGER);
      const theme = oneOf(m.theme, ['dark', 'light'] as const);
      const palette = oneOf(m.palette, DARK_PALETTES);
      const state = viewState(m.state);
      const bytes = buffer(m.data, BUFFER_CAP);
      const url = m.url === null ? null : isCapabilityUrl(m.url) ? m.url : undefined;
      if (d === null || name === null || size === null || theme === null || palette === null) return null;
      if (state === undefined || bytes === undefined || url === undefined) return null;
      // Exactly one source.
      if ((bytes === null) === (url === null)) return null;
      return { v: 1, type: 'open', doc: d, name, size, theme, palette, state, data: bytes, url };
    }
    case 'command': {
      const d = doc(m);
      const c = command(m.command);
      return d === null || c === null ? null : { v: 1, type: 'command', doc: d, command: c };
    }
    case 'password': {
      const d = doc(m);
      const password = str(m.password, 1024);
      return d === null || password === null ? null : { v: 1, type: 'password', doc: d, password };
    }
    case 'resource': {
      const d = doc(m);
      const req = int(m.req, 0, DOC_MAX);
      const mime = str(m.mime, 128);
      // The parent holds each page's own cap (RESOURCE_MAX, MODEL_RESOURCE_MAX).
      const data = buffer(m.data, BUFFER_CAP);
      if (d === null || req === null || mime === null || data === undefined) return null;
      return { v: 1, type: 'resource', doc: d, req, mime, data };
    }
    case 'theme': {
      const theme = oneOf(m.theme, ['dark', 'light'] as const);
      const palette = oneOf(m.palette, DARK_PALETTES);
      return theme === null || palette === null ? null : { v: 1, type: 'theme', theme, palette };
    }
    case 'reset':
      return { v: 1, type: 'reset' };
    default:
      return null;
  }
}

/** A link a PDF asked to open: web and mail addresses only (the link dialog shows it). */
export function isOpenableLink(x: unknown): x is string {
  if (typeof x !== 'string' || x.length > TEXT_MAX) return false;
  try {
    const u = new URL(x);
    // The app's own hosts are no web page (pdf.js turns addresses in the text into links).
    if (/^(tauri|ipc|asset|monolith-fs|monolith-view)\.localhost$/u.test(u.hostname)) return false;
    return (
      (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:') &&
      !u.username &&
      !u.password
    );
  } catch {
    return false;
  }
}

/** Whether `s` holds a C0 control character. */
function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) < 0x20) return true;
  return false;
}

/** A resource path an HTML document asked for: relative, `/`-separated, plain segments. */
export function isResourcePath(x: unknown): x is string {
  if (typeof x !== 'string' || x === '' || x.length > 1024) return false;
  if (x.startsWith('/') || /[\\:?#%]/u.test(x) || hasControl(x)) return false;
  return x.split('/').every((seg) => seg !== '' && seg !== '.');
}

/** A model's facts, for the footer: numbers only. */
function model(m: Obj): FromFrame | null {
  const d = doc(m);
  const format = oneOf(m.format, ['glb', 'gltf', 'obj', 'stl', 'ply', 'fbx', '3mf'] as const);
  const COUNT = 1e12;
  const triangles = int(m.triangles, 0, COUNT);
  const vertices = int(m.vertices, 0, COUNT);
  const points = int(m.points, 0, COUNT);
  const meshes = int(m.meshes, 0, COUNT);
  const materials = int(m.materials, 0, COUNT);
  const textures = int(m.textures, 0, COUNT);
  const noted = int(m.noted, 0, COUNT);
  const dropped = int(m.dropped, 0, COUNT);
  const grid = num(m.grid, 0, 1e18);
  const unit = m.metersPerUnit === null ? null : (num(m.metersPerUnit, 1e-12, 1e12) ?? undefined);
  const size = Array.isArray(m.size) && m.size.length === 3 ? m.size.map((x) => num(x, 0, 1e18)) : null;
  if (d === null || format === null || unit === undefined || grid === null) return null;
  if (triangles === null || vertices === null || points === null || meshes === null) return null;
  if (materials === null || textures === null || noted === null || dropped === null) return null;
  const [x, y, z] = size ?? [];
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return null;
  return {
    v: 1,
    type: 'model',
    doc: d,
    format,
    triangles,
    vertices,
    points,
    meshes,
    materials,
    textures,
    size: [x, y, z],
    metersPerUnit: unit,
    grid,
    noted,
    dropped,
  };
}

/** What the parent accepts from a frame (after the source and origin checks). */
export function parseFromFrame(data: unknown): FromFrame | null {
  const m = obj(data);
  if (!m || m.v !== PROTOCOL_VERSION) return null;
  switch (m.type) {
    case 'ready': {
      const page = oneOf(m.page, PAGES);
      return page === null ? null : { v: 1, type: 'ready', page };
    }
    case 'received': {
      const d = doc(m);
      const bytes = int(m.bytes, 0, BUFFER_CAP);
      return d === null || bytes === null ? null : { v: 1, type: 'received', doc: d, bytes };
    }
    case 'status': {
      const d = doc(m);
      const status = oneOf(m.status, [
        'loading',
        'shown',
        'failed',
        'needPassword',
        'wrongPassword',
      ] as const);
      const error = m.error === null ? null : oneOf(m.error, DOC_ERRORS);
      if (d === null || status === null || (m.error !== null && error === null)) return null;
      return { v: 1, type: 'status', doc: d, status, error };
    }
    case 'view': {
      const d = doc(m);
      const page = int(m.page, 0, PAGES_MAX);
      const pages = int(m.pages, 0, PAGES_MAX);
      const scale = scaleValue(m.scale);
      const percent = int(m.percent, 0, 10_000);
      const thumbs = bool(m.thumbs);
      if (
        d === null ||
        page === null ||
        pages === null ||
        scale === null ||
        percent === null ||
        thumbs === null
      )
        return null;
      return { v: 1, type: 'view', doc: d, page, pages, scale, percent, thumbs };
    }
    case 'find': {
      const d = doc(m);
      const result = oneOf(m.result, ['found', 'notFound', 'wrapped', 'pending'] as const);
      const current = int(m.current, 0, 1_000_000);
      const total = int(m.total, 0, 1_000_000);
      if (d === null || result === null || current === null || total === null) return null;
      return { v: 1, type: 'find', doc: d, result, current, total };
    }
    case 'info': {
      const d = doc(m);
      const loaded = int(m.loaded, 0, 100_000);
      const blocked = int(m.blocked, 0, 100_000);
      const removed = int(m.removed, 0, 100_000);
      if (d === null || loaded === null || blocked === null || removed === null) return null;
      return { v: 1, type: 'info', doc: d, loaded, blocked, removed };
    }
    case 'link': {
      const d = doc(m);
      return d === null || !isOpenableLink(m.url) ? null : { v: 1, type: 'link', doc: d, url: m.url };
    }
    case 'resource': {
      const d = doc(m);
      const req = int(m.req, 0, DOC_MAX);
      if (d === null || req === null || !isResourcePath(m.path)) return null;
      return { v: 1, type: 'resource', doc: d, req, path: m.path };
    }
    case 'model':
      return model(m);
    case 'modelView': {
      const d = doc(m);
      const wireframe = bool(m.wireframe);
      const grid = bool(m.grid);
      const axes = bool(m.axes);
      const background = oneOf(m.background, ['theme', 'light', 'dark'] as const);
      const up = oneOf(m.up, ['y', 'z'] as const);
      const notes = bool(m.notes);
      if (d === null || wireframe === null || grid === null || axes === null) return null;
      if (background === null || up === null || notes === null) return null;
      return { v: 1, type: 'modelView', doc: d, wireframe, grid, axes, background, up, notes };
    }
    case 'camera': {
      const d = doc(m);
      const theta = num(m.theta, -Math.PI, Math.PI);
      const phi = num(m.phi, 0, Math.PI);
      return d === null || theta === null || phi === null
        ? null
        : { v: 1, type: 'camera', doc: d, theta, phi };
    }
    case 'limit': {
      const d = doc(m);
      const what = oneOf(m.what, LIMITS);
      const value = int(m.value, 0, Number.MAX_SAFE_INTEGER);
      const cap = int(m.cap, 0, Number.MAX_SAFE_INTEGER);
      if (d === null || what === null || value === null || cap === null) return null;
      return { v: 1, type: 'limit', doc: d, what, value, cap };
    }
    case 'shortcut': {
      const key = oneOf(m.key, ['find', 'escape'] as const);
      return key === null ? null : { v: 1, type: 'shortcut', key };
    }
    default:
      return null;
  }
}
