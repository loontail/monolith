// Pictures of a conversation in the lightbox (docs/design/redesign/chat.md 2.8): the images results
// carried, stored by hash, and images of the project. A picture is shown from its own address and
// copied from its own bytes, which the workspace reads (the window may not fetch them).

import type { RootInfo } from '$lib/ipc/bindings';
import type { ImageRef } from '$lib/chat/events';
import { attachmentsRoot, originalUrl } from '$lib/chat/originals';
import { thumbnailUrl } from '$lib/chat/thumbnails';
import { i18n } from '$lib/i18n/index.svelte';
import { notices } from '$lib/stores';
import { readWhole } from '$lib/viewers/files';
import { workspace } from '$lib/workspace';

export interface Picture {
  key: string;
  /** "Page 3 of 12", a file's name. */
  label: string;
  /** Its address: the original's, else the thumbnail's; null when neither is kept. */
  src(): Promise<string | null>;
  /** Its bytes, when they can be read. */
  blob(): Promise<Blob | null>;
  /** Opens its file. */
  open?: () => void;
}

/** No picture larger than this is copied. */
const COPY_MAX = 64 * 1024 * 1024;

async function bytesOf(root: Pick<RootInfo, 'id'>, path: string): Promise<Blob | null> {
  const stats = await workspace.fsStat(root.id, [path]);
  const size = stats.status === 'ok' ? stats.data[0]?.stat?.size : undefined;
  if (size === undefined) return null;
  const read = await readWhole(root, path, size, COPY_MAX);
  return read.ok ? new Blob([read.data]) : null;
}

/** An image a result carried. */
export function storedPicture(image: ImageRef, label: string): Picture {
  return {
    key: image.hash,
    label,
    src: async () =>
      (await originalUrl(image.sessionId, image.hash)) ?? (await thumbnailUrl(image.sessionId, image.hash)),
    blob: async () => {
      const root = await attachmentsRoot(image.sessionId);
      const bytes = root ? await bytesOf(root, image.hash) : null;
      return bytes ? bytes.slice(0, bytes.size, image.mediaType) : null;
    },
  };
}

/** An image of the project. */
export function filePicture(root: RootInfo, path: string, src: string, open: () => void): Picture {
  return {
    key: src,
    label: path.split('/').at(-1) ?? path,
    src: () => Promise.resolve(src),
    blob: () => bytesOf(root, path),
    open,
  };
}

/** Puts a picture on the clipboard, as PNG (what it takes); says so, or that it could not. */
export async function copyPicture(picture: Picture): Promise<void> {
  const t = i18n.t;
  try {
    const bytes = await picture.blob();
    if (!bytes) throw new Error('not kept');
    const bitmap = await createImageBitmap(bytes);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
    bitmap.close();
    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': await canvas.convertToBlob({ type: 'image/png' }) }),
    ]);
    notices.push('info', t('paths.copied'));
  } catch {
    notices.push('info', t('paths.copyFailed'));
  }
}
