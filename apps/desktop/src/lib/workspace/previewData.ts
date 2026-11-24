// The W5-05 previews on this side: the framed bodies, the notes' words, the archive tree, the
// grid's geometry and the font's character list. Plain data in and out (tested without a page).

import type { ArchiveEntry, FontRange, PreviewNote } from '$lib/ipc/bindings';
import type { MessageKey } from '$lib/i18n/en';

/** A body with a header in front: a little-endian `u32` length, that many bytes, the rest. */
export function unframe(buffer: ArrayBuffer): { header: string; body: Uint8Array<ArrayBuffer> } | null {
  if (buffer.byteLength < 4) return null;
  const n = new DataView(buffer).getUint32(0, true);
  if (4 + n > buffer.byteLength) return null;
  return {
    header: new TextDecoder().decode(new Uint8Array(buffer, 4, n)),
    body: new Uint8Array(buffer, 4 + n),
  };
}

/** The header of `preview_archive_entry`'s body (monolith-core's `EntryHeader`). */
export interface EntryHeader {
  view: 'text' | 'image' | 'hex';
  /** The image type ("" otherwise). */
  mime: string;
  /** The body is the beginning of the entry only. */
  truncated: boolean;
  /** Bytes the entry unpacked to (as far as it was read). */
  size: number;
  encoding: string | null;
}

/** An archive entry's header and bytes. */
export function unframeEntry(
  buffer: ArrayBuffer,
): { header: EntryHeader; body: Uint8Array<ArrayBuffer> } | null {
  const f = unframe(buffer);
  if (!f) return null;
  try {
    return { header: JSON.parse(f.header) as EntryHeader, body: f.body };
  } catch {
    return null;
  }
}

/** Picture types a part or an entry may be shown as through `<img>`. */
const PICTURES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/svg+xml',
]);

/** A `blob:` picture of bytes the core sent, or null for any other type. */
export function pictureBlob(mime: string, body: Uint8Array<ArrayBuffer>): Blob | null {
  return PICTURES.has(mime) ? new Blob([body], { type: mime }) : null;
}

/** A note's key; the words are in i18n/en/documents.ts. */
export function noteKey(note: PreviewNote): MessageKey {
  return `preview.note.${note.code}` as MessageKey;
}

/** Why a file is not shown, from the core's error code. */
export function problemKey(code: string | null | undefined): MessageKey {
  switch (code) {
    case 'tooLarge':
    case 'damaged':
    case 'encrypted':
    case 'unsupported':
    case 'notFound':
    case 'inUse':
      return `preview.problem.${code}`;
    default:
      return 'preview.problem.other';
  }
}

// --- The grid ------------------------------------------------------------------------------

/** The tallest scroll area (Chromium cuts elements near 33.5 million pixels). */
export const MAX_SCROLL = 30_000_000;

export interface Scroll {
  /** The scroll area's height. */
  height: number;
  /** The first and last row to draw (the last excluded). */
  from: number;
  to: number;
  /** Where row `from` is drawn inside the scroll area. */
  top: number;
}

/**
 * Which rows are in view. A table taller than the browser's limit scrolls in proportion: the
 * scroll area is cut to `MAX_SCROLL` and the rows are placed at the view.
 */
export function scrollRows(total: number, rowHeight: number, scrollTop: number, view: number): Scroll {
  const real = total * rowHeight;
  const height = Math.min(real, MAX_SCROLL);
  const span = Math.max(1, height - view);
  const ratio = real > height ? (real - view) / span : 1;
  const at = Math.min(Math.max(0, scrollTop) * ratio, Math.max(0, real - view));
  const overscan = 10;
  const from = Math.max(0, Math.floor(at / rowHeight) - overscan);
  const to = Math.min(total, Math.ceil((at + view) / rowHeight) + overscan);
  return { height, from, to, top: scrollTop - (at - from * rowHeight) };
}

// --- Archives ------------------------------------------------------------------------------

export interface ArchiveRow {
  entry: ArchiveEntry;
  /** The folder part, with its `/`. */
  folder: string;
  name: string;
}

/** The files of a listing (folders that hold none are left out), by path, filtered by name. */
export function archiveRows(entries: readonly ArchiveEntry[], filter: string): ArchiveRow[] {
  const needle = filter.trim().toLowerCase();
  const out: ArchiveRow[] = [];
  for (const entry of entries) {
    if (entry.isDir) continue;
    if (needle && !entry.path.toLowerCase().includes(needle)) continue;
    const cut = entry.path.lastIndexOf('/') + 1;
    out.push({ entry, folder: entry.path.slice(0, cut), name: entry.path.slice(cut) || entry.path });
  }
  return out.sort((a, b) => (a.entry.path < b.entry.path ? -1 : a.entry.path > b.entry.path ? 1 : 0));
}

/** Sixteen bytes a row, as text. */
export function hexDump(bytes: Uint8Array): string {
  const rows: string[] = [];
  for (let at = 0; at < bytes.length; at += 16) {
    const part = bytes.subarray(at, at + 16);
    let hex = '';
    let text = '';
    for (let i = 0; i < 16; i++) {
      hex += i < part.length ? `${part[i].toString(16).padStart(2, '0')} ` : '   ';
      if (i === 7) hex += ' ';
      if (i < part.length) text += part[i] >= 0x20 && part[i] < 0x7f ? String.fromCharCode(part[i]) : '.';
    }
    rows.push(`${at.toString(16).padStart(8, '0')}  ${hex} ${text}`);
  }
  return rows.join('\n');
}

// --- Fonts ---------------------------------------------------------------------------------

/** Whether a font maps every letter of `text`. */
export function covers(ranges: readonly FontRange[], text: string): boolean {
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (c === 0x20) continue;
    if (!ranges.some((r) => c >= r.first && c <= r.last)) return false;
  }
  return true;
}

/** The first `limit` printable characters a font maps. */
export function characters(ranges: readonly FontRange[], limit: number): string[] {
  const out: string[] = [];
  for (const r of ranges) {
    for (let c = r.first; c <= r.last; c++) {
      if (out.length >= limit) return out;
      // Controls, separators, surrogates and private spaces draw nothing useful.
      if (c <= 0x20 || (c >= 0x7f && c <= 0xa0) || (c >= 0xd800 && c <= 0xdfff) || c === 0xfeff) continue;
      if (c >= 0x2000 && c <= 0x200f) continue;
      if (c >= 0x2028 && c <= 0x202f) continue;
      if (c >= 0x2060 && c <= 0x206f) continue;
      out.push(String.fromCodePoint(c));
    }
  }
  return out;
}
