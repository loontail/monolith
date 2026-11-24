// Inflating with a cap (W5-04). A few KiB of deflate can hold gigabytes, so a 3MF's parts and
// an FBX's arrays inflate in steps of 16 KiB of input (at most 16.5 MB of output each, the
// format's 1032:1), and stop at the part's cap or the file's.
//
// scripts/vendor.mjs maps three's own copy of fflate (`examples/jsm/libs/fflate.module.js`,
// which FBXLoader inflates with) to this file, so FBXLoader has the same caps.

import { Inflate, Unzlib } from 'fflate';
import { INFLATE_ALL_MAX, INFLATE_ONE_MAX, invalid, over } from './limits';

const STEP = 16 * 1024;

/** What may still be inflated for the file this worker opens (one worker per file). */
let left = INFLATE_ALL_MAX;

/** Gives the budget back (tests: a worker opens one file). */
export function resetInflateBudget(): void {
  left = INFLATE_ALL_MAX;
}

type Stream = {
  ondata: ((chunk: Uint8Array, final: boolean) => void) | null;
  push(chunk: Uint8Array, final?: boolean): void;
};

function run(make: () => Stream, data: Uint8Array, cap: number): Uint8Array {
  const limit = Math.min(cap, INFLATE_ONE_MAX);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const stream = make();
  stream.ondata = (chunk) => {
    total += chunk.byteLength;
    if (total > limit) throw over('bytes', total, limit);
    if (chunk.byteLength > left)
      throw over('bytes', INFLATE_ALL_MAX + chunk.byteLength - left, INFLATE_ALL_MAX);
    left -= chunk.byteLength;
    if (chunk.byteLength > 0) chunks.push(chunk);
  };
  for (let at = 0; at < data.byteLength || at === 0; at += STEP) {
    const end = Math.min(data.byteLength, at + STEP);
    stream.push(data.subarray(at, end), end >= data.byteLength);
    if (end >= data.byteLength) break;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** A raw deflate stream (a ZIP entry), at most `cap` bytes out. */
export function inflateRaw(data: Uint8Array, cap: number): Uint8Array {
  return run(() => new Inflate() as unknown as Stream, data, cap);
}

/** A zlib stream, under the same caps: what FBXLoader calls for its compressed arrays. */
export function unzlibSync(data: Uint8Array): Uint8Array {
  return run(() => new Unzlib() as unknown as Stream, data, INFLATE_ONE_MAX);
}

// ---- ZIP (a 3MF package) ---------------------------------------------------------------

const ENTRIES_MAX = 10_000;

interface ZipEntry {
  method: number;
  packed: number;
  size: number;
  offset: number;
  flags: number;
}

/** A ZIP's central directory; entries are inflated one at a time, on request. */
export class Zip {
  readonly #bytes: Uint8Array;
  readonly #view: DataView;
  readonly #entries = new Map<string, ZipEntry>();

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const end = this.#endRecord();
    if (end < 0) throw invalid('no ZIP directory');
    const count = this.#view.getUint16(end + 10, true);
    const start = this.#view.getUint32(end + 16, true);
    if (start === 0xffffffff || count === 0xffff) throw invalid('a ZIP64 package');
    if (count > ENTRIES_MAX) throw over('objects', count, ENTRIES_MAX);
    const names = new TextDecoder('utf-8');
    let at = start;
    for (let i = 0; i < count; i++) {
      if (at + 46 > bytes.length || this.#view.getUint32(at, true) !== 0x02014b50)
        throw invalid('a damaged ZIP directory');
      const nameLength = this.#view.getUint16(at + 28, true);
      const extra = this.#view.getUint16(at + 30, true);
      const comment = this.#view.getUint16(at + 32, true);
      const name = names.decode(bytes.subarray(at + 46, at + 46 + nameLength));
      const key = Zip.key(name);
      // The first entry of a name counts; a later one cannot replace it.
      if (!this.#entries.has(key)) {
        this.#entries.set(key, {
          flags: this.#view.getUint16(at + 8, true),
          method: this.#view.getUint16(at + 10, true),
          packed: this.#view.getUint32(at + 20, true),
          size: this.#view.getUint32(at + 24, true),
          offset: this.#view.getUint32(at + 42, true),
        });
      }
      at += 46 + nameLength + extra + comment;
    }
  }

  /** Part names compare without case and without a leading slash (OPC). */
  static key(name: string): string {
    return name.replaceAll('\\', '/').replace(/^\/+/u, '').toLowerCase();
  }

  #endRecord(): number {
    const from = Math.max(0, this.#bytes.length - 22 - 0xffff);
    for (let at = this.#bytes.length - 22; at >= from; at--) {
      if (this.#view.getUint32(at, true) === 0x06054b50) return at;
    }
    return -1;
  }

  has(name: string): boolean {
    return this.#entries.has(Zip.key(name));
  }

  /** The part names that end with `suffix` (lowercase). */
  names(suffix: string): string[] {
    return [...this.#entries.keys()].filter((n) => n.endsWith(suffix));
  }

  read(name: string, cap: number): Uint8Array | null {
    const entry = this.#entries.get(Zip.key(name));
    if (!entry) return null;
    if (entry.size > cap) throw over('bytes', entry.size, cap);
    if ((entry.flags & 1) !== 0) throw invalid('an encrypted ZIP entry');
    const at = entry.offset;
    if (at + 30 > this.#bytes.length || this.#view.getUint32(at, true) !== 0x04034b50)
      throw invalid('a damaged ZIP entry');
    const start = at + 30 + this.#view.getUint16(at + 26, true) + this.#view.getUint16(at + 28, true);
    const end = start + entry.packed;
    if (end > this.#bytes.length) throw invalid('a truncated ZIP entry');
    const data = this.#bytes.subarray(start, end);
    if (entry.method === 0) {
      if (data.byteLength > cap) throw over('bytes', data.byteLength, cap);
      return data.slice();
    }
    if (entry.method !== 8) throw invalid('a ZIP method other than stored and deflate');
    return inflateRaw(data, cap);
  }
}
