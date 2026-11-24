// What the parent does for a viewer frame (W4-01): it reads the file through the workspace
// guard (frames never see paths), and for an HTML document it resolves the relative
// resources the frame asks for inside the document's own root; for a 3D model, its buffers,
// materials and textures the same way (W5-04).

import type { RootInfo, ViewerStatus } from '$lib/ipc/bindings';
import { workspace } from '$lib/workspace';
import { MODEL_RESOURCE_MAX, RESOURCE_MAX } from './protocol';

/** fs_read_range's largest answer. */
const CHUNK = 4 * 1024 * 1024;

let status: Promise<ViewerStatus> | null = null;

/** Whether viewer frames can show (asked once per run; the handler cannot come later). */
export function viewerStatus(): Promise<ViewerStatus> {
  status ??= workspace
    .viewerStatus()
    .then((r) =>
      r.status === 'ok' ? r.data : { available: false, reason: 'noHandler' as const, origin: '' },
    )
    .catch(() => ({ available: false, reason: 'noHandler' as const, origin: '' }));
  return status;
}

/** Forgets the answer (tests). */
export function resetViewerStatus(): void {
  status = null;
}

export type ReadResult = { ok: true; data: ArrayBuffer } | { ok: false; error: 'tooLarge' | 'unreadable' };

/**
 * The whole file as one buffer, read in parts of 4 MiB (the buffer is transferred to the
 * frame afterwards, never copied). Stops early when the file shrank under the read.
 */
export async function readWhole(
  root: Pick<RootInfo, 'id'>,
  path: string,
  size: number,
  cap: number,
): Promise<ReadResult> {
  if (size > cap) return { ok: false, error: 'tooLarge' };
  const out = new Uint8Array(size);
  let offset = 0;
  while (offset < size) {
    const len = Math.min(CHUNK, size - offset);
    const r = await workspace.fsReadRange(root.id, path, offset, len);
    if (r.status !== 'ok') return { ok: false, error: 'unreadable' };
    const part = new Uint8Array(r.data);
    out.set(part.subarray(0, Math.min(part.byteLength, size - offset)), offset);
    offset += part.byteLength;
    if (part.byteLength < len) break;
  }
  return { ok: true, data: offset >= size ? out.buffer : out.slice(0, offset).buffer };
}

/** The folder of a root-relative path (`a/b/c.html` → `a/b`). */
export function folderOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

/**
 * A resource the document at `docPath` names (`img/a.png`, `../css/site.css`), as a path in
 * the same root, or null when it leaves the root. The frame already made it relative and
 * dropped schemes, queries and fragments (`isResourcePath`); the guard checks the rest.
 */
export function resolveResource(docPath: string, ref: string): string | null {
  const parts = folderOf(docPath).split('/').filter(Boolean);
  for (const seg of ref.split('/')) {
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else if (seg !== '.' && seg !== '') {
      parts.push(seg);
    }
  }
  return parts.length > 0 ? parts.join('/') : null;
}

const MIME: Readonly<Record<string, string>> = {
  png: 'image/png',
  apng: 'image/apng',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  css: 'text/css',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
};

/** What a 3D model's file may ask for: buffers, materials and textures. */
const MODEL_MIME: Readonly<Record<string, string>> = {
  bin: 'application/octet-stream',
  glbin: 'application/octet-stream',
  mtl: 'text/plain',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tga: 'image/x-tga',
  ktx2: 'image/ktx2',
};

/** Whose resources are read: a static page's, or a 3D model's. */
export type ResourceFor = 'html' | 'model';

/** The type a resource is sent as; null for anything else (not read). */
export function resourceMime(path: string, of: ResourceFor = 'html'): string | null {
  const name = path.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  const types = of === 'model' ? MODEL_MIME : MIME;
  return dot > 0 ? (types[name.slice(dot + 1).toLowerCase()] ?? null) : null;
}

/** Reads one resource of the same root: a static page's image, style sheet or font, or a 3D
 * model's buffer, material file or texture. */
export async function readResource(
  root: Pick<RootInfo, 'id'>,
  docPath: string,
  ref: string,
  of: ResourceFor = 'html',
): Promise<{ mime: string; data: ArrayBuffer } | null> {
  const path = resolveResource(docPath, ref);
  const mime = path ? resourceMime(path, of) : null;
  if (!path || !mime) return null;
  try {
    const st = await workspace.fsStat(root.id, [path]);
    const item = st.status === 'ok' ? st.data[0] : null;
    if (!item?.stat || item.stat.isDir) return null;
    const cap = of === 'model' ? MODEL_RESOURCE_MAX : RESOURCE_MAX;
    const r = await readWhole(root, path, item.stat.size, cap);
    return r.ok ? { mime, data: r.data } : null;
  } catch {
    return null;
  }
}
