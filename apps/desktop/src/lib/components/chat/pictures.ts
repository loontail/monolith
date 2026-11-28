// Pictures of a conversation in its media viewer: the images messages and results carried, stored
// by hash, a new message's own preview, and images of the project. A picture is shown from its own
// address and copied from its own bytes, which the workspace reads (the window may not fetch them);
// one that is a file of the chat's roots (or shows a page of one) can be opened elsewhere, and one
// whose original the runtime kept (a stored one's, a new message's once stored) saved as a file of the
// user's choice or shown in Explorer.

import type { RootInfo } from '$lib/ipc/bindings';
import type { ImageRef } from '$lib/chat/events';
import { attachmentsRoot, originalUrl } from '$lib/chat/originals';
import { thumbnailUrl } from '$lib/chat/thumbnails';
import { i18n } from '$lib/i18n/index.svelte';
import { runtime } from '$lib/runtime';
import { notices } from '$lib/stores';
import { readWhole } from '$lib/viewers/files';
import { fileUrl, thumbUrl, workspace } from '$lib/workspace';
import type { Resolved } from '$lib/workspace/links';
import { viewerOf } from '$lib/workspace/preview';

export interface Picture {
  key: string;
  /** "Page 3", a file's name. */
  label: string;
  /** Its address: the original's, else the thumbnail's; null when neither is kept. */
  src(): Promise<string | null>;
  /** A small one, for the viewer's strip. */
  thumb(): Promise<string | null>;
  /** Its bytes, when they can be read. */
  blob(): Promise<Blob | null>;
  /** The file it is or shows a page of, in the chat's roots; absent or null: it is none. */
  file?: () => Promise<Resolved | null>;
  /** Where the runtime keeps its original (a stored one's); absent or null: not kept. */
  original?: () => Promise<Kept | null>;
}

/** A stored picture's original: a file of the chat's attachments root, named by its hash. */
export interface Kept {
  root: RootInfo;
  path: string;
  /** The stored image (Save as copies its original). */
  image: ImageRef;
  /** The name Save as suggests (a sent image's own); empty: the runtime's. */
  name: string;
}

/** No picture larger than this is copied. */
const COPY_MAX = 64 * 1024 * 1024;
/** Px of the strip's small pictures, twice their size on screen. */
const THUMB_WIDTH = 112;

async function bytesOf(root: Pick<RootInfo, 'id'>, path: string): Promise<Blob | null> {
  const stats = await workspace.fsStat(root.id, [path]);
  const size = stats.status === 'ok' ? stats.data[0]?.stat?.size : undefined;
  if (size === undefined) return null;
  const read = await readWhole(root, path, size, COPY_MAX);
  return read.ok ? new Blob([read.data]) : null;
}

/**
 * An image the runtime stored: a message's, a result's, a document's page; `file` is where it came
 * from, `name` what Save as suggests.
 */
export function storedPicture(
  image: ImageRef,
  label: string,
  file?: () => Promise<Resolved | null>,
  name = '',
): Picture {
  return {
    key: image.hash,
    label,
    src: async () =>
      (await originalUrl(image.sessionId, image.hash)) ?? (await thumbnailUrl(image.sessionId, image.hash)),
    thumb: () => thumbnailUrl(image.sessionId, image.hash),
    blob: async () => {
      const root = await attachmentsRoot(image.sessionId);
      const bytes = root ? await bytesOf(root, image.hash) : null;
      return bytes ? bytes.slice(0, bytes.size, image.mediaType) : null;
    },
    file,
    original: () => keptOf(image, name),
  };
}

/** Where the runtime keeps the original of a stored image; null when it does not (only its thumbnail). */
async function keptOf(image: ImageRef, name: string): Promise<Kept | null> {
  const root = await attachmentsRoot(image.sessionId);
  if (!root) return null;
  const stats = await workspace.fsStat(root.id, [image.hash]);
  return stats.status === 'ok' && stats.data[0]?.stat ? { root, path: image.hash, image, name } : null;
}

/**
 * A new message's own preview (`blob:` or `data:`); `stored` is the image the runtime stored of it once
 * it took the message, whose original can be saved or shown in Explorer.
 */
export function localPicture(
  url: string,
  label: string,
  stored: () => ImageRef | null = () => null,
  name = '',
): Picture {
  return {
    key: url,
    label,
    src: () => Promise.resolve(url),
    thumb: () => Promise.resolve(url),
    // Drawn from the picture itself: the window may not fetch its own `blob:` addresses.
    blob: async () => {
      const img = new Image();
      img.src = url;
      await img.decode();
      return pngOf(await createImageBitmap(img));
    },
    original: async () => {
      const image = stored();
      return image ? keptOf(image, name) : null;
    },
  };
}

/** An image file of the chat's roots, where the core found it. */
export function filePicture(found: Resolved, src: string, label: string): Picture {
  const { root, target } = found;
  return {
    key: src,
    label,
    src: () => Promise.resolve(src),
    thumb: () =>
      Promise.resolve(
        viewerOf(target.path) === 'svg' ? src : (thumbUrl(root, target.path, THUMB_WIDTH) ?? src),
      ),
    blob: () => bytesOf(root, target.path),
    file: () => Promise.resolve(found),
  };
}

/** The address of an image file the core found; null when it is no image the window shows. */
export function imageAddress(found: Resolved | null): string | null {
  const viewer = found && !found.isDir ? viewerOf(found.target.path, found.stat) : null;
  return found && (viewer === 'image' || viewer === 'svg') ? fileUrl(found.root, found.target.path) : null;
}

async function pngOf(bitmap: ImageBitmap): Promise<Blob> {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.convertToBlob({ type: 'image/png' });
}

/**
 * Puts a picture on the clipboard as PNG (what it takes); says so, or that it could not. The
 * clipboard is asked at once, within the click, and given the picture once it is drawn.
 */
export async function copyPicture(picture: Picture): Promise<void> {
  const t = i18n.t;
  const png = (async () => {
    const bytes = await picture.blob();
    if (!bytes) throw new Error('not kept');
    return bytes.type === 'image/png' ? bytes : pngOf(await createImageBitmap(bytes));
  })();
  // Where it fails, the clipboard's refusal says so.
  void png.catch(() => undefined);
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    notices.push('info', t('paths.copied'));
  } catch {
    notices.push('error', t('paths.copyFailed'));
  }
}

/**
 * Save as for a kept original (the user's click): the system save dialog, then "Saved" with Show in
 * Explorer, or why it could not be saved. A cancelled dialog says nothing.
 */
export async function savePicture(kept: Kept): Promise<void> {
  const t = i18n.t;
  const sessions = runtime().sessions;
  const r = await sessions.saveImage(kept.image.sessionId, kept.image.hash, kept.name).catch(() => null);
  if (!r || r.status === 'error') {
    notices.push('error', t('attachment.saveFailed'));
    return;
  }
  const path = r.data;
  if (!path) return;
  notices.push('info', t('attachment.saved'), {
    action: {
      label: t('paths.menu.explorer'),
      run: () =>
        void sessions.exportShow(path).then((shown) => {
          if (shown.status === 'error') notices.push('error', t('paths.open.failed'));
        }),
    },
  });
}
