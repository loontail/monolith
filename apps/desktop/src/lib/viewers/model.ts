// What the 3D viewer's tab knows about a file before its frame does (W5-04).

/** How long the frame may take before its tab gives up: the frame's own limit for this size
 * (src-viewers/model/limits.ts) and some more, since the frame should say it first. */
export function modelLoadLimit(size: number): number {
  return Math.min(180_000, 30_000 + (size / (2 * 1024 * 1024)) * 1000) + 15_000;
}

/** Whether the first bytes are text (no NUL in 8 KiB): an ASCII STL, PLY or FBX. */
export function textHead(bytes: Uint8Array): boolean {
  return bytes.length > 0 && !bytes.subarray(0, 8192).includes(0);
}
