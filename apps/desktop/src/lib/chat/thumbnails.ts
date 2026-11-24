// Thumbnails of stored images (W2-09): `attachment_thumbnail` returns raw bytes, shown
// through `blob:` addresses (CSP img-src allows blob:). One request per image and chat; the
// addresses of the least recently used ones are revoked past MAX_URLS. Bytes only ever come
// from the runtime, never from a path or a remote address (brief 9.2).

import { runtime } from '$lib/runtime';

/** Thumbnails kept as `blob:` addresses at once. */
export const MAX_URLS = 160;

const cache = new Map<string, Promise<string | null>>();

function revoke(entry: Promise<string | null>): void {
  void entry.then((url) => {
    if (url) URL.revokeObjectURL(url);
  });
}

/** The `blob:` address of an image's thumbnail, or null when the runtime has none. */
export function thumbnailUrl(sessionId: string, hash: string): Promise<string | null> {
  const key = `${sessionId}/${hash}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const entry = (async () => {
    const r = await runtime().sessions.thumbnail(sessionId, hash);
    if (r.status !== 'ok' || !(r.data instanceof ArrayBuffer) || r.data.byteLength === 0) {
      // Not cached: an image stored later in this run (a resumed chat) can still show.
      cache.delete(key);
      return null;
    }
    return URL.createObjectURL(new Blob([r.data]));
  })();
  cache.set(key, entry);
  while (cache.size > MAX_URLS) {
    const [oldest, value] = cache.entries().next().value as [string, Promise<string | null>];
    cache.delete(oldest);
    revoke(value);
  }
  return entry;
}

/** Drops every cached address (tests). */
export function clearThumbnails(): void {
  for (const entry of cache.values()) revoke(entry);
  cache.clear();
}
