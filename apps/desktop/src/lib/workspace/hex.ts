// The hex view's model (W3-06b; ide-program §2.11): 16-byte rows over 64 KiB pages read
// with `fs_read_range`, offset and ASCII columns, and the data inspector's readings of the
// bytes at the selected offset. View only (W4-02 edits).

/** Bytes per row. */
export const ROW_BYTES = 16;
/** Bytes per IPC read. */
export const PAGE_BYTES = 64 * 1024;

export function hex(n: number, width: number): string {
  return n.toString(16).toUpperCase().padStart(width, '0');
}

/** Width of the offset column for a file of `size` bytes (at least 8 digits). */
export function offsetWidth(size: number): number {
  return Math.max(8, Math.ceil(Math.log2(Math.max(2, size)) / 4));
}

/** A byte as the ASCII column shows it: printable ASCII, else a dot. */
export function asciiOf(byte: number): string {
  return byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : '.';
}

export interface HexRow {
  offset: number;
  /** The row's bytes (fewer on the last row). */
  bytes: number[];
}

/** The row at `index` from the page that holds it (`page` starts at `pageStart`). */
export function rowOf(page: Uint8Array, pageStart: number, index: number, size: number): HexRow | null {
  const offset = index * ROW_BYTES;
  if (offset >= size) return null;
  const from = offset - pageStart;
  if (from < 0 || from >= page.length) return null;
  const end = Math.min(from + ROW_BYTES, page.length, size - pageStart);
  return { offset, bytes: [...page.subarray(from, end)] };
}

/** The page holding `offset`. */
export function pageOf(offset: number): number {
  return Math.floor(offset / PAGE_BYTES);
}

/**
 * Notes that page `n` was read, in `order` (oldest first; a page read again moves to the end, so it
 * is there once), and returns the oldest pages beyond `keep`, which go.
 */
export function keepPage(order: number[], n: number, keep: number): number[] {
  const at = order.indexOf(n);
  if (at >= 0) order.splice(at, 1);
  order.push(n);
  return order.length > keep ? order.splice(0, order.length - keep) : [];
}

export interface Reading {
  label: string;
  value: string;
}

/**
 * The data inspector: the bytes from the selection read as integers (both byte orders where
 * it matters), floats, binary and a UTF-8 character. A reading needs its full width of bytes.
 */
export function inspect(bytes: Uint8Array, littleEndian: boolean): Reading[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Reading[] = [];
  const n = bytes.byteLength;
  if (n >= 1) {
    out.push({ label: 'binary', value: (bytes[0] ?? 0).toString(2).padStart(8, '0') });
    out.push({ label: 'uint8', value: String(view.getUint8(0)) });
    out.push({ label: 'int8', value: String(view.getInt8(0)) });
  }
  if (n >= 2) {
    out.push({ label: 'uint16', value: String(view.getUint16(0, littleEndian)) });
    out.push({ label: 'int16', value: String(view.getInt16(0, littleEndian)) });
  }
  if (n >= 4) {
    out.push({ label: 'uint32', value: String(view.getUint32(0, littleEndian)) });
    out.push({ label: 'int32', value: String(view.getInt32(0, littleEndian)) });
    out.push({ label: 'float32', value: formatFloat(view.getFloat32(0, littleEndian)) });
  }
  if (n >= 8) {
    out.push({ label: 'uint64', value: view.getBigUint64(0, littleEndian).toString() });
    out.push({ label: 'int64', value: view.getBigInt64(0, littleEndian).toString() });
    out.push({ label: 'float64', value: formatFloat(view.getFloat64(0, littleEndian)) });
  }
  const ch = utf8At(bytes);
  if (ch) out.push({ label: 'utf-8', value: ch });
  return out;
}

function formatFloat(x: number): string {
  if (!Number.isFinite(x)) return String(x);
  const abs = Math.abs(x);
  return abs !== 0 && (abs < 1e-6 || abs >= 1e15) ? x.toExponential(6) : String(Number(x.toPrecision(9)));
}

/** The UTF-8 character starting at the first byte, as a visible code point; null when not one. */
export function utf8At(bytes: Uint8Array): string | null {
  const b0 = bytes[0];
  if (b0 === undefined) return null;
  const len =
    b0 < 0x80
      ? 1
      : b0 >= 0xc2 && b0 < 0xe0
        ? 2
        : b0 >= 0xe0 && b0 < 0xf0
          ? 3
          : b0 >= 0xf0 && b0 < 0xf5
            ? 4
            : 0;
  if (len === 0 || bytes.length < len) return null;
  try {
    const s = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, len));
    const cp = s.codePointAt(0) ?? 0;
    const label = `U+${hex(cp, 4)}`;
    // Controls and invisible characters only by their number.
    return cp < 0x20 || (cp >= 0x7f && cp < 0xa0) || /\p{Cf}|\p{Zl}|\p{Zp}/u.test(s)
      ? label
      : `${s} ${label}`;
  } catch {
    return null;
  }
}
