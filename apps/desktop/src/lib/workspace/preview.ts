// Which view opens a file (W3-06b; docs/design/ide-program.md §2): the `file` tab (code and
// text, W3-14's editor) or one of the `preview` tab's viewers. Decided from the name, with
// the core's `fs_stat` kind and size when known. Risky formats stay out of the webview:
// PDF, static HTML and 3D models open in viewer frames (a second origin without IPC; W4-01,
// W5-04); office files and the rest open with their own app on a click.

import type { FileKind, FsStat } from '$lib/ipc/bindings';

export type ViewerKind =
  | 'image'
  | 'svg'
  | 'video'
  | 'audio'
  | 'markdown'
  | 'json'
  | 'table'
  /** The large-text and log viewer (line index, ANSI colours, tail). */
  | 'lines'
  | 'hex'
  /** pdf.js in a viewer frame (W4-01). */
  | 'pdf'
  /** A static HTML page in a viewer frame, without scripts or network (W4-01). */
  | 'html'
  /** A 3D model in a viewer frame (W5-04). */
  | 'model'
  /** STEP, IGES, BREP: the user's FreeCAD on a click, when installed (W5-04). */
  | 'cad'
  /** Known but not shown here (office, archives, fonts, other images): facts and Open with. */
  | 'external';

/** Images Chromium shows itself through `<img>`. */
const IMAGES = new Set([
  'png',
  'apng',
  'jpg',
  'jpeg',
  'jfif',
  'pjpeg',
  'gif',
  'webp',
  'avif',
  'bmp',
  'ico',
  'cur',
]);
/** Video and audio the webview plays (H.264 MP4 and MOV, WebM, Ogg; ide-program §2.5). */
const VIDEO = new Set(['mp4', 'm4v', 'webm', 'mov', 'ogv']);
const AUDIO = new Set(['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'oga', 'opus']);
/** Containers and codecs that may not play: tried, with "Open with" beside the player. */
const MAYBE_VIDEO = new Set(['mkv', 'avi', 'wmv', 'mpeg', 'mpg']);
const MAYBE_AUDIO = new Set(['wma', 'aif', 'aiff']);
const MARKDOWN = new Set(['md', 'markdown', 'mdown', 'mkd']);
const JSON_EXT = new Set(['json', 'jsonc', 'json5', 'geojson', 'webmanifest', 'har']);
const LINES = new Set(['log', 'jsonl', 'ndjson', 'out', 'err']);
const TABLE = new Set(['csv', 'tsv', 'tab']);
const HTML = new Set(['html', 'htm', 'xhtml']);
/** 3D formats the model page reads (src-viewers/model/sniff.ts). */
const MODEL = new Set(['glb', 'gltf', 'vrm', 'obj', 'stl', 'ply', 'fbx', '3mf']);
/** Those that are text whatever they hold (the others may be). */
const MODEL_TEXT = new Set(['gltf', 'obj']);
const CAD = new Set(['step', 'stp', 'iges', 'igs', 'brep', 'brp']);
/** Executables and installers: bytes only, never their app (ide §5.6, W3-06a's block list). */
const EXECUTABLE = new Set([
  'exe',
  'dll',
  'msi',
  'msix',
  'appx',
  'sys',
  'scr',
  'com',
  'cpl',
  'ocx',
  'pif',
  'bin',
  'so',
  'dylib',
  'o',
  'lib',
  'a',
  'pdb',
  'class',
  'pyc',
  'wasm',
]);
const EXTERNAL = new Set([
  'docx',
  'doc',
  'odt',
  'rtf',
  'pptx',
  'ppt',
  'odp',
  'xlsx',
  'xlsm',
  'xlsb',
  'xls',
  'ods',
  'epub',
  'tif',
  'tiff',
  'heic',
  'heif',
  'psd',
  'jxl',
  'zip',
  'tar',
  'tgz',
  'gz',
  '7z',
  'rar',
  'ttf',
  'otf',
  'woff',
  'woff2',
  'mid',
  'midi',
]);

/**
 * A text above this opens in the large-text viewer instead of the file tab. W3-14's editor
 * takes text up to 20 MiB (its plain band above 5 MB; ide-program W3-14 "Size bands"), so
 * the two meet at its limit (`EDIT_MAX_BYTES` in lib/workspace/editor/setup.ts).
 */
export const LARGE_TEXT = 20 * 1024 * 1024;

export function extensionOf(name: string): string {
  const base = name.split(/[\\/]/u).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/**
 * The viewer for `name`, or null for the file tab. `stat` refines it: the core's kind for a
 * name without a known extension, and the size (a large text goes to the line viewer).
 */
export function viewerOf(name: string, stat?: Pick<FsStat, 'kind' | 'size'> | null): ViewerKind | null {
  const ext = extensionOf(name);
  if (ext === 'svg') return 'svg';
  if (IMAGES.has(ext)) return 'image';
  if (VIDEO.has(ext) || MAYBE_VIDEO.has(ext)) return 'video';
  if (AUDIO.has(ext) || MAYBE_AUDIO.has(ext)) return 'audio';
  if (MARKDOWN.has(ext)) return 'markdown';
  if (JSON_EXT.has(ext)) return 'json';
  if (TABLE.has(ext)) return 'table';
  if (LINES.has(ext)) return 'lines';
  if (EXECUTABLE.has(ext)) return 'hex';
  if (ext === 'pdf') return 'pdf';
  if (HTML.has(ext)) return 'html';
  if (MODEL.has(ext)) return 'model';
  if (CAD.has(ext)) return 'cad';
  // A material file is text, whatever the core calls its kind.
  if (ext === 'mtl') return null;
  if (EXTERNAL.has(ext)) return 'external';
  return fromKind(stat?.kind ?? null, stat?.size ?? 0);
}

function fromKind(kind: FileKind | null, size: number): ViewerKind | null {
  switch (kind) {
    case 'binary':
      return 'hex';
    case 'pdf':
      return 'pdf';
    case 'image':
    case 'archive':
    case 'font':
    case 'model3d':
    case 'document':
      return 'external';
    case 'video':
      return 'video';
    case 'audio':
      return 'audio';
    case 'code':
    case 'text':
    case 'markdown':
    case 'table':
    case 'notebook':
      return size > LARGE_TEXT ? 'lines' : null;
    default:
      return null;
  }
}

/** A page the browser pane can run (W4-08b). */
export function isPage(name: string): boolean {
  return HTML.has(extensionOf(name));
}

/** The player may not handle this container or codec (MKV, AVI, WMV, …). */
export function mayNotPlay(name: string): boolean {
  const ext = extensionOf(name);
  return MAYBE_VIDEO.has(ext) || MAYBE_AUDIO.has(ext);
}

/** Opening with the default app is refused for these; Explorer is offered instead. */
export function isExecutable(name: string): boolean {
  return (
    EXECUTABLE.has(extensionOf(name)) ||
    ['ps1', 'bat', 'cmd', 'vbs', 'js', 'jse', 'wsf', 'hta', 'lnk', 'reg'].includes(extensionOf(name))
  );
}

/** A viewer whose file is also text: it offers "Open as text" (the file tab). */
export function hasSource(viewer: ViewerKind, name = ''): boolean {
  if (viewer === 'model') return MODEL_TEXT.has(extensionOf(name));
  return (
    viewer === 'svg' ||
    viewer === 'markdown' ||
    viewer === 'json' ||
    viewer === 'table' ||
    viewer === 'lines' ||
    viewer === 'html' ||
    viewer === 'cad'
  );
}

/**
 * Where a link opens: a viewer, or the file tab when the link names a line (an Edit row, a
 * `path:line`) and the file is also text, since only the source has lines.
 */
export function openAs(
  name: string,
  stat: Pick<FsStat, 'kind' | 'size'> | null | undefined,
  hasLine: boolean,
): { kind: 'preview'; viewer: ViewerKind } | { kind: 'file' } {
  const viewer = viewerOf(name, stat);
  if (!viewer) return { kind: 'file' };
  if (hasLine && viewer !== 'lines' && hasSource(viewer, name)) return { kind: 'file' };
  return { kind: 'preview', viewer };
}
