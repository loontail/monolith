// The previews parsed in Rust, on this side: the framed bodies, the notes' words, the archive tree, the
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

/**
 * The header of `preview_archive_entry`'s body (monolith-core's `EntryHeader`); the body is the
 * entry's bytes as they unpack.
 */
export interface EntryHeader {
  view: 'text' | 'image' | 'hex';
  /** The image type ("" otherwise). */
  mime: string;
  /** Bytes the entry unpacked to. */
  size: number;
  /** A text's encoding, as WHATWG names it (TextDecoder takes it). */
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

/** Notes of several levels (a file's and its table's) as one each: the counts of a code add up. */
export function mergeNotes(...lists: readonly (readonly PreviewNote[])[]): PreviewNote[] {
  const byCode = new Map<string, PreviewNote>();
  for (const note of lists.flat()) {
    const have = byCode.get(note.code);
    byCode.set(note.code, have ? { ...have, count: have.count + note.count } : note);
  }
  return [...byCode.values()];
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
 * Which rows are in view. `view` is the rows' own height on screen (without a header that stays
 * over them); `room` is the empty space under the last row (a floating bar's), which the scroll area
 * has after the rows. Scrolled to the end, the last row ends `room` above the bottom. A table taller
 * than the browser's limit scrolls in proportion: the scroll area is cut to `MAX_SCROLL` and the
 * rows are placed at the view.
 */
export function scrollRows(
  total: number,
  rowHeight: number,
  scrollTop: number,
  view: number,
  room = 0,
): Scroll {
  const real = total * rowHeight;
  const height = Math.min(real, MAX_SCROLL);
  /** How far the rows scroll, and how far the scroll area does. */
  const end = Math.max(0, real + room - view);
  const span = Math.max(0, height + room - view);
  const ratio = real > height && span > 0 ? end / span : 1;
  const at = Math.min(Math.max(0, scrollTop) * ratio, end);
  const overscan = 10;
  const from = Math.max(0, Math.floor(at / rowHeight) - overscan);
  const to = Math.min(total, Math.ceil((at + view) / rowHeight) + overscan);
  return { height, from, to, top: scrollTop - (at - from * rowHeight) };
}

// --- Archives ------------------------------------------------------------------------------

/** A folder or a file of an archive's tree; folders are made from the files' paths. */
export interface ArchiveNode {
  /**
   * Unique in the tree: `e` and the entry's index for a file, `d` and the path for a folder. An
   * archive may hold one path twice (appended to a tar, a zip with a name repeated), or a file and a
   * folder of one name.
   */
  id: string;
  /** The path in the archive, without a trailing `/`; "" for the top. */
  path: string;
  name: string;
  /** Null for a folder. */
  entry: ArchiveEntry | null;
  children: ArchiveNode[];
}

/** The files of a listing as a tree, folders first, each level by name. */
export function archiveTree(entries: readonly ArchiveEntry[]): ArchiveNode {
  const top: ArchiveNode = { id: 'd', path: '', name: '', entry: null, children: [] };
  const folders = new Map<string, ArchiveNode>([['', top]]);
  const folder = (path: string): ArchiveNode => {
    const have = folders.get(path);
    if (have) return have;
    const cut = path.lastIndexOf('/');
    const node: ArchiveNode = { id: `d${path}`, path, name: path.slice(cut + 1), entry: null, children: [] };
    folders.set(path, node);
    folder(cut < 0 ? '' : path.slice(0, cut)).children.push(node);
    return node;
  };
  for (const entry of entries) {
    const path = entry.path.replace(/\/+$/u, '');
    if (!path) continue;
    if (entry.isDir) {
      folder(path);
      continue;
    }
    const cut = path.lastIndexOf('/');
    folder(cut < 0 ? '' : path.slice(0, cut)).children.push({
      id: `e${entry.index}`,
      path,
      name: path.slice(cut + 1) || path,
      entry,
      children: [],
    });
  }
  const order = (a: ArchiveNode, b: ArchiveNode) =>
    Number(a.entry !== null) - Number(b.entry !== null) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const sort = (node: ArchiveNode) => {
    node.children.sort(order);
    for (const child of node.children) if (child.entry === null) sort(child);
  };
  sort(top);
  return top;
}

export interface ArchiveRow {
  node: ArchiveNode;
  depth: number;
  open: boolean;
}

/**
 * The rows the tree shows: the open folders' children, or with a filter the files whose path holds
 * it (any case) and the folders on the way to them, all open.
 */
export function archiveRows(tree: ArchiveNode, open: ReadonlySet<string>, filter: string): ArchiveRow[] {
  const needle = filter.trim().toLowerCase();
  const out: ArchiveRow[] = [];
  /** Whether the node has a file that matches, below it or itself. */
  const matches = (node: ArchiveNode): boolean =>
    node.entry !== null ? node.path.toLowerCase().includes(needle) : node.children.some(matches);
  const walk = (node: ArchiveNode, depth: number) => {
    for (const child of node.children) {
      if (needle && !matches(child)) continue;
      const unfolded = child.entry === null && (needle !== '' || open.has(child.path));
      out.push({ node: child, depth, open: unfolded });
      if (unfolded) walk(child, depth + 1);
    }
  };
  walk(tree, 0);
  return out;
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
