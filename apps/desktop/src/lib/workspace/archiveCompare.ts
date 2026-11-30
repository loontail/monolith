// Compare, from an archive's question about a taken name: the archive's file and the file of the
// same name on disk, read for a look before the question is answered. Text side by side; files
// that are not text by their sizes and whether their bytes are the same. Reads only.

import type { ClashPair, RootId } from '$lib/ipc/bindings';
import type { WorkspaceApi } from './index';
import { unframeEntry } from './previewData';

/** The most of a text each side shows (characters); a larger one is too large to compare here. */
export const COMPARE_TEXT_MAX = 4 * 1024 * 1024;
/** Files that are not text are compared byte for byte up to this size (one ranged read). */
export const COMPARE_BYTES_MAX = 4 * 1024 * 1024;

export type Compared =
  | { kind: 'text'; a: string; b: string; same: boolean }
  | { kind: 'bytes'; a: number; b: number; same: boolean | null }
  | { kind: 'failed'; code: string | null };

type Api = Pick<WorkspaceApi, 'previewArchiveEntry' | 'fsReadText' | 'fsReadRange' | 'fsStat'>;

/** The same bytes. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function decode(body: Uint8Array, encoding: string): string {
  try {
    return new TextDecoder(encoding).decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}

/**
 * The archive's entry `pair.entry` (in `archive`) and the file `pair.path` (in the root `disk`),
 * as they compare.
 */
export async function compareSides(
  api: Api,
  archive: { root: RootId; path: string },
  disk: RootId,
  pair: ClashPair,
): Promise<Compared> {
  const [entry, text] = await Promise.all([
    api.previewArchiveEntry(archive.root, archive.path, pair.entry),
    api.fsReadText(disk, pair.path, null),
  ]);
  if (entry.status !== 'ok') return { kind: 'failed', code: entry.error.code ?? null };
  const got = unframeEntry(entry.data);
  if (!got) return { kind: 'failed', code: null };
  const { header, body } = got;
  const inArchive = header.view === 'text' && header.encoding ? decode(body, header.encoding) : null;
  if (inArchive !== null && text.status === 'ok') {
    const onDisk = text.data.text;
    if (inArchive.length > COMPARE_TEXT_MAX || onDisk.length > COMPARE_TEXT_MAX)
      return { kind: 'failed', code: 'tooLarge' };
    return { kind: 'text', a: inArchive, b: onDisk, same: inArchive === onDisk };
  }
  if (text.status !== 'ok' && text.error.code !== 'binary' && text.error.code !== 'tooLarge')
    return { kind: 'failed', code: text.error.code ?? null };
  // Not text on one side or both: the sizes, and the bytes where they are small enough.
  const stat = await api.fsStat(disk, [pair.path]);
  const size = stat.status === 'ok' ? stat.data[0]?.stat?.size : undefined;
  if (size === undefined || size === null) return { kind: 'failed', code: null };
  if (size !== body.length) return { kind: 'bytes', a: body.length, b: size, same: false };
  if (size > COMPARE_BYTES_MAX) return { kind: 'bytes', a: body.length, b: size, same: null };
  const range = await api.fsReadRange(disk, pair.path, 0, size);
  if (range.status !== 'ok') return { kind: 'bytes', a: body.length, b: size, same: null };
  return { kind: 'bytes', a: body.length, b: size, same: sameBytes(body, new Uint8Array(range.data)) };
}
