// The original of a stored image (W3-06b): the chat's attachments root, served read-only by
// `monolith-fs` (`<attachments>\<hash>`, its type sniffed from the bytes). The lightbox shows
// it at full size; when it is not kept (only the thumbnail is), the thumbnail shows instead.

import type { RootInfo } from '$lib/ipc/bindings';
import { fileUrl, workspace } from '$lib/workspace';

const roots = new Map<string, Promise<RootInfo | null>>();

/** The folder of a chat's stored images, when it has one. */
export function attachmentsRoot(sessionId: string): Promise<RootInfo | null> {
  let hit = roots.get(sessionId);
  if (!hit) {
    hit = workspace
      .wsRoots({ kind: 'chat', id: sessionId })
      .then((r) => (r.status === 'ok' ? (r.data.find((root) => root.kind === 'attachments') ?? null) : null))
      .catch(() => null);
    // An empty answer is asked again next time (the folder appears with the first image).
    void hit.then((root) => {
      if (!root) roots.delete(sessionId);
    });
    roots.set(sessionId, hit);
  }
  return hit;
}

/** The original's address, or null (no attachments root, a bad hash). */
export async function originalUrl(sessionId: string, hash: string): Promise<string | null> {
  if (!/^[0-9a-f]{64}$/u.test(hash)) return null;
  const root = await attachmentsRoot(sessionId);
  return root ? fileUrl(root, hash) : null;
}
