// Which view opens a file (W3-06b; docs/design/ide-program.md §2): the `file` tab (code and
// text, W3-14's editor) or one of the `preview` tab's viewers. Decided from the name, with
// the core's `fs_stat` kind and size when known. Risky formats stay out of the webview:
// PDF, static HTML and 3D models open in viewer frames (a second origin without IPC; W4-01,
// W5-04); office files, books, notebooks, archives, data and fonts are parsed in Rust (W5-05)
// and shown as plain text, tables and pictures; the rest opens with its own app on a click.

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
  /** Spreadsheets, SQLite and Parquet: tables parsed in Rust (W5-05). */
  | 'data'
  | 'archive'
  /** DOCX, PPTX, ODT and ODP as an outline. */
  | 'document'
  /** Old office formats: the user's LibreOffice, or their own app. */
  | 'office'
  | 'epub'
  | 'notebook'
  | 'font'
  /** Pictures Chromium does not draw, as PNG from the core. */
  | 'picture'
  /** YAML, TOML and XML as a tree (asked for; they open as text). */
  | 'tree'
  /** A 3D model in a viewer frame (W5-04). */
  | 'model'
  /** STEP, IGES, BREP: the user's FreeCAD on a click, when installed (W5-04). */
  | 'cad'
  /** Known but not shown here (other images and archives): facts and Open with. */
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
  // Chromium's own decoder; an older WebView2 says it cannot show it.
  'jxl',
]);
/** Pictures the core draws as PNG (W5-05; `monolith-preview`'s picture.rs). */
const PICTURES = new Set([
  'tif',
  'tiff',
  'tga',
  'dds',
  'qoi',
  'pbm',
  'pgm',
  'ppm',
  'pnm',
  'pam',
  'hdr',
  'exr',
  'psd',
]);
/** Tables parsed in Rust. */
const DATA = new Set([
  'xlsx',
  'xlsm',
  'xltx',
  'xltm',
  'xlsb',
  'xls',
  'ods',
  'ots',
  'parquet',
  'sqlite',
  'sqlite3',
  'db3',
  's3db',
  'gpkg',
]);
const ARCHIVES = new Set([
  'zip',
  'jar',
  'war',
  'whl',
  'nupkg',
  'vsix',
  'apk',
  'crate',
  'tar',
  'tgz',
  'gz',
  'xz',
  'txz',
  'zst',
  'tzst',
]);
const DOCUMENTS = new Set([
  'docx',
  'docm',
  'dotx',
  'dotm',
  'pptx',
  'pptm',
  'ppsx',
  'ppsm',
  'potx',
  'potm',
  'odt',
  'ott',
  'odp',
  'otp',
]);
const OLD_OFFICE = new Set(['doc', 'dot', 'rtf', 'ppt', 'pps', 'pot']);
const FONTS = new Set(['ttf', 'otf', 'ttc', 'woff', 'woff2']);
/** Text with a tree view (`monolith-preview`'s tree.rs), and the largest one. */
const TREES = new Set([
  'yaml',
  'yml',
  'toml',
  'xml',
  'xsd',
  'xsl',
  'xslt',
  'plist',
  'csproj',
  'fsproj',
  'vbproj',
  'props',
  'targets',
  'rss',
  'atom',
  'wsdl',
  'xaml',
  'resx',
  'nuspec',
]);
export const TREE_MAX = 8 * 1024 * 1024;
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
  'heic',
  'heif',
  'jxr',
  'wdp',
  '7z',
  'rar',
  'bz2',
  'cab',
  'iso',
  'arrow',
  'feather',
  'eot',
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
  if (PICTURES.has(ext)) return 'picture';
  if (DATA.has(ext)) return 'data';
  // A .db is usually SQLite: the core looked at its first bytes when the kind is known.
  if (ext === 'db') return stat?.kind === 'binary' ? 'hex' : 'data';
  if (ARCHIVES.has(ext)) return 'archive';
  if (DOCUMENTS.has(ext)) return 'document';
  if (OLD_OFFICE.has(ext)) return 'office';
  if (FONTS.has(ext)) return 'font';
  if (ext === 'epub') return 'epub';
  if (ext === 'ipynb') return 'notebook';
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
    case 'table':
      // By its first bytes (a database named anything); text tables have a known extension.
      return 'data';
    case 'archive':
      return 'archive';
    case 'image':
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

/** Whether a text file has a tree view ("Open as tree"). */
export function hasTree(name: string, size = 0): boolean {
  return TREES.has(extensionOf(name)) && size <= TREE_MAX;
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
    viewer === 'notebook' ||
    viewer === 'tree' ||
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
