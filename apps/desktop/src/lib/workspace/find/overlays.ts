// The unsaved texts of open editors one search takes in place of their files (files-editor.md 2.2),
// within the core's limits: 64 texts and 8 MiB of UTF-8 in all (`OVERLAY_CAP`, `OVERLAY_BYTES`). The
// core refuses the whole search over them, so a text that does not fit is left out here and its
// file is searched on the disk instead.

import type { SearchOverlay } from '$lib/ipc/bindings';

export const OVERLAYS = 64;
export const OVERLAY_BYTES = 8 << 20;

/** The UTF-8 length of a text, as the core counts it (a lone surrogate is U+FFFD there: 3 bytes). */
export function utf8Length(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/** The texts that fit, in their order. */
export function fitOverlays(texts: Iterable<SearchOverlay>): SearchOverlay[] {
  const out: SearchOverlay[] = [];
  let bytes = 0;
  for (const o of texts) {
    if (out.length >= OVERLAYS) break;
    const size = utf8Length(o.text);
    if (bytes + size > OVERLAY_BYTES) continue;
    bytes += size;
    out.push(o);
  }
  return out;
}
